package ai.substream.android.service

import ai.substream.android.audio.MicrophoneAudioCapture
import ai.substream.android.audio.PcmUtils
import ai.substream.android.audio.PlaybackAudioCapture
import ai.substream.android.data.AppSettings
import ai.substream.android.data.CaptionStage
import ai.substream.android.data.CaptionUpdate
import ai.substream.android.data.CaptureSource
import ai.substream.android.data.EngineMode
import ai.substream.android.data.OverlayPosition
import ai.substream.android.data.SubtitleMode
import ai.substream.android.data.TranslationDisplayMode
import ai.substream.android.data.TranslationMode
import ai.substream.android.engine.LocalWhisperEngine
import ai.substream.android.net.CloudRealtimeClient
import ai.substream.android.overlay.CaptionOverlay
import android.Manifest
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel

class CaptureService : Service() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val mainHandler = Handler(Looper.getMainLooper())

    private var projection: MediaProjection? = null
    private var playbackCapture: PlaybackAudioCapture? = null
    private var micCapture: MicrophoneAudioCapture? = null
    private var overlay: CaptionOverlay? = null
    private var cloudClient: CloudRealtimeClient? = null
    private var localEngine: LocalWhisperEngine? = null
    private var activeSettings: AppSettings? = null
    private var activeSource: CaptureSource = CaptureSource.PhoneAudio
    private var isSessionActive = false
    private var activeCaption: ScheduledCaption? = null
    private val captionQueue = mutableListOf<ScheduledCaption>()
    private var renderLoopScheduled = false
    private val renderCaptionRunnable = object : Runnable {
        override fun run() {
            renderLoopScheduled = false
            renderScheduledCaption()
        }
    }
    private var lastSilentStatusAt = 0L
    private var lastSpeechAtMs = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopCapture(statusAfterStop = "Capture stopped")
                stopSelf()
            }
            ACTION_START -> startCapture(intent)
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        stopCapture(statusAfterStop = null)
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun startCapture(intent: Intent) {
        releaseActiveResources(stopProjection = true, hideOverlay = false)
        ensureNotificationChannel(this)

        val settings = intent.toSettings()
        val requestedSource = when (settings.captureSource) {
            CaptureSource.Microphone -> CaptureSource.Microphone
            else -> CaptureSource.PhoneAudio
        }

        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0)
        val resultData = intent.getParcelableExtraCompat<Intent>(EXTRA_RESULT_DATA)
        val hasProjectionGrant = resultCode == Activity.RESULT_OK && resultData != null

        val initialSource = when {
            requestedSource == CaptureSource.Microphone -> CaptureSource.Microphone
            hasProjectionGrant -> CaptureSource.PhoneAudio
            settings.autoMicFallback && hasRecordAudioPermission() -> CaptureSource.Microphone
            else -> CaptureSource.PhoneAudio
        }

        val initialFgsType = foregroundTypeFor(initialSource)
        val promoted = promoteToForeground("Starting capture", initialFgsType)
        if (!promoted) {
            failAndStop("Foreground service could not start on this Android version.")
            return
        }

        if (!hasRecordAudioPermission()) {
            failAndStop("RECORD_AUDIO permission is required.")
            return
        }

        if (initialSource == CaptureSource.PhoneAudio && !hasProjectionGrant) {
            failAndStop("Screen audio capture permission was not granted.")
            return
        }

        activeSettings = settings
        activeSource = initialSource
        isSessionActive = true
        lastSpeechAtMs = 0L
        lastSilentStatusAt = 0L

        val createdOverlay = overlay ?: CaptionOverlay(this)
        val overlayShown = runCatching {
            createdOverlay.show(settings)
            true
        }.getOrElse { err ->
            Log.e(TAG, "CaptionOverlay.show failed", err)
            false
        }
        if (!overlayShown) {
            failAndStop("Overlay permission is required for captions.")
            return
        }
        overlay = createdOverlay

        CaptureRuntimeState.onServiceStarted(
            source = initialSource,
            status = "Starting ${settings.engine.wireValue}",
        )
        updateStatus("Starting ${settings.engine.wireValue}")

        val captureSampleRate = when (settings.engine) {
            EngineMode.CloudRealtime,
            EngineMode.RealtimeTranslate -> PcmUtils.REALTIME_SAMPLE_RATE
            EngineMode.LocalWhisper -> PcmUtils.SAMPLE_RATE
        }

        if (!startTranscriptionEngine(settings, captureSampleRate)) {
            return
        }

        if (initialSource == CaptureSource.Microphone) {
            startMicrophoneCapture(settings, captureSampleRate)
        } else {
            startPhoneAudioCapture(settings, captureSampleRate, resultCode, resultData!!)
        }
    }

    private fun startTranscriptionEngine(settings: AppSettings, captureSampleRate: Int): Boolean {
        return when (settings.engine) {
            EngineMode.CloudRealtime,
            EngineMode.RealtimeTranslate -> {
                if (settings.normalizedWebSocketUrl() == null) {
                    failAndStop("Invalid backend URL. Use ws://<PC-LAN-IP>:8765/ws")
                    return false
                }
                runCatching {
                    cloudClient = CloudRealtimeClient(
                        settings = settings,
                        onCaption = ::updateCaption,
                        onStatus = ::updateStatus,
                    ).also { it.connect(captureSampleRate) }
                    true
                }.getOrElse { err ->
                    Log.e(TAG, "CloudRealtimeClient failed to start", err)
                    failAndStop("Backend connection failed: ${err.message ?: err.javaClass.simpleName}")
                    false
                }
            }
            EngineMode.LocalWhisper -> {
                runCatching {
                    localEngine = LocalWhisperEngine(
                        context = this,
                        settings = settings,
                        onCaption = ::updateCaption,
                        onStatus = ::updateStatus,
                    ).also { it.start() }
                    true
                }.getOrElse { err ->
                    Log.e(TAG, "LocalWhisperEngine failed to start", err)
                    failAndStop("Local Whisper failed: ${err.message ?: err.javaClass.simpleName}")
                    false
                }
            }
        }
    }

    private fun startPhoneAudioCapture(
        settings: AppSettings,
        captureSampleRate: Int,
        resultCode: Int,
        resultData: Intent,
    ) {
        val projectionManager = getSystemService(MediaProjectionManager::class.java)
        val obtainedProjection = runCatching {
            projectionManager.getMediaProjection(resultCode, resultData)
        }.getOrElse { err ->
            Log.e(TAG, "getMediaProjection threw", err)
            if (settings.autoMicFallback) {
                fallbackToMicrophone(
                    settings = settings,
                    captureSampleRate = captureSampleRate,
                    reason = "Phone audio unavailable (${err.javaClass.simpleName}); switched to microphone.",
                )
            } else {
                failAndStop("MediaProjection failed: ${err.message ?: err.javaClass.simpleName}")
            }
            return
        }

        if (obtainedProjection == null) {
            if (settings.autoMicFallback) {
                fallbackToMicrophone(
                    settings = settings,
                    captureSampleRate = captureSampleRate,
                    reason = "MediaProjection returned null; switched to microphone.",
                )
            } else {
                failAndStop("MediaProjection could not start.")
            }
            return
        }

        obtainedProjection.registerCallback(
            object : MediaProjection.Callback() {
                override fun onStop() {
                    if (!isSessionActive || activeSource != CaptureSource.PhoneAudio) return
                    Log.i(TAG, "MediaProjection onStop callback")
                    projection = null
                    stopCapture(stopProjection = false, statusAfterStop = "Screen audio capture stopped.")
                    stopSelf()
                }
            },
            mainHandler,
        )
        projection = obtainedProjection

        val audioCapture = PlaybackAudioCapture(obtainedProjection, captureSampleRate)
        val result = audioCapture.start(
            scope = serviceScope,
            onAudio = { bytes, capturedAtMs -> handleCapturedAudio(settings, bytes, capturedAtMs) },
            onStatus = ::updateStatus,
            onFailure = { reason ->
                mainHandler.post {
                    if (!isSessionActive) return@post
                    if (settings.autoMicFallback) {
                        fallbackToMicrophone(settings, captureSampleRate, "$reason Switching to microphone.")
                    } else {
                        failAndStop(reason)
                    }
                }
            },
        )

        if (result.isSuccess) {
            playbackCapture = audioCapture
            CaptureRuntimeState.onServiceStarted(CaptureSource.PhoneAudio, "Capturing phone audio")
        } else {
            audioCapture.stop()
            val errorMsg = result.exceptionOrNull()?.message ?: "Phone audio capture failed to initialize."
            if (settings.autoMicFallback) {
                fallbackToMicrophone(
                    settings = settings,
                    captureSampleRate = captureSampleRate,
                    reason = "$errorMsg Switched to microphone.",
                )
            } else {
                failAndStop(errorMsg)
            }
        }
    }

    private fun fallbackToMicrophone(
        settings: AppSettings,
        captureSampleRate: Int,
        reason: String,
    ) {
        Log.w(TAG, "Falling back to microphone: $reason")
        playbackCapture?.stop()
        playbackCapture = null
        projection?.runCatching { stop() }
        projection = null

        activeSource = CaptureSource.Microphone
        if (!promoteToForeground(reason, foregroundTypeFor(CaptureSource.Microphone))) {
            failAndStop("Microphone fallback could not promote foreground service.")
            return
        }
        updateStatus(reason)
        startMicrophoneCapture(settings, captureSampleRate)
    }

    private fun startMicrophoneCapture(settings: AppSettings, captureSampleRate: Int) {
        val capture = MicrophoneAudioCapture(captureSampleRate)
        val result = capture.start(
            scope = serviceScope,
            onAudio = { bytes, capturedAtMs -> handleCapturedAudio(settings, bytes, capturedAtMs) },
            onStatus = ::updateStatus,
            onFailure = { reason ->
                mainHandler.post {
                    if (isSessionActive) failAndStop(reason)
                }
            },
        )
        if (result.isSuccess) {
            micCapture = capture
            activeSource = CaptureSource.Microphone
            CaptureRuntimeState.onServiceStarted(CaptureSource.Microphone, "Listening via microphone")
        } else {
            capture.stop()
            failAndStop(result.exceptionOrNull()?.message ?: "Microphone capture failed.")
        }
    }

    private fun handleCapturedAudio(settings: AppSettings, bytes: ByteArray, capturedAtMs: Long) {
        if (!isSessionActive) return
        val rms = PcmUtils.rms(bytes)
        val isSilent = rms < SILENCE_RMS

        if (!isSilent) {
            lastSpeechAtMs = capturedAtMs
        }

        val msSinceSpeech = if (lastSpeechAtMs == 0L) Long.MAX_VALUE else capturedAtMs - lastSpeechAtMs

        when (settings.engine) {
            EngineMode.CloudRealtime,
            EngineMode.RealtimeTranslate -> {
                if (!isSilent || msSinceSpeech <= VAD_SILENCE_TAIL_MS) {
                    cloudClient?.sendPcm16(bytes, capturedAtMs)
                }
            }
            EngineMode.LocalWhisper -> {
                if (!isSilent || msSinceSpeech <= LOCAL_SPEECH_TAIL_MS) {
                    localEngine?.acceptPcm(bytes)
                }
            }
        }

        if (isSilent && msSinceSpeech > SILENT_STATUS_THRESHOLD_MS) {
            maybeShowSilentStatus()
            clearCaptionIfSafe()
        }
    }

    private fun promoteToForeground(status: String, fgsType: Int): Boolean {
        return runCatching {
            val notification = buildNotification(status)
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgsType)
            true
        }.getOrElse { err ->
            Log.e(TAG, "ServiceCompat.startForeground failed for type=$fgsType", err)
            false
        }
    }

    private fun foregroundTypeFor(source: CaptureSource): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            when (source) {
                CaptureSource.Microphone -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                CaptureSource.PhoneAudio,
                CaptureSource.CaptionBridge -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            }
        } else {
            0
        }
    }

    private fun failAndStop(reason: String) {
        Log.e(TAG, "Stopping CaptureService with error: $reason")
        CaptureRuntimeState.onServiceError(reason)
        stopCapture(stopProjection = true, statusAfterStop = null)
        stopSelf()
    }

    private fun releaseActiveResources(stopProjection: Boolean, hideOverlay: Boolean) {
        playbackCapture?.stop()
        playbackCapture = null
        micCapture?.stop()
        micCapture = null
        cloudClient?.close()
        cloudClient = null
        localEngine?.close()
        localEngine = null
        mainHandler.removeCallbacks(renderCaptionRunnable)
        renderLoopScheduled = false
        activeCaption = null
        captionQueue.clear()
        if (stopProjection) {
            projection?.runCatching { stop() }
        }
        projection = null
        if (hideOverlay) {
            overlay?.hide()
            overlay = null
        }
    }

    private fun stopCapture(
        stopProjection: Boolean = true,
        statusAfterStop: String? = "Capture stopped",
    ) {
        isSessionActive = false
        activeSettings = null
        releaseActiveResources(stopProjection = stopProjection, hideOverlay = true)
        runCatching { ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE) }
        if (statusAfterStop != null) {
            CaptureRuntimeState.onServiceStopped(statusAfterStop)
        }
    }

    private fun maybeShowSilentStatus() {
        val now = System.currentTimeMillis()
        if (now - lastSilentStatusAt > 4_000) {
            lastSilentStatusAt = now
            val msg = if (activeSource == CaptureSource.Microphone) {
                "Listening via microphone — waiting for speech."
            } else {
                "No capturable phone audio. Video may be paused, silent, or DRM-blocked (try Mic or Caption Bridge)."
            }
            updateStatus(msg)
        }
    }

    private fun updateCaption(update: CaptionUpdate) {
        mainHandler.post {
            if (!isSessionActive) return@post
            enqueueCaptionUpdate(update)
        }
    }

    private fun enqueueCaptionUpdate(update: CaptionUpdate) {
        val settings = activeSettings ?: return
        if (update.stage == CaptionStage.Source && !settings.showSourceFirst) return

        val item = update.toScheduledCaption(settings) ?: return
        val isTranslation = item.stage == CaptionStage.Translation
        if (isTranslation) {
            Log.d(
                TAG,
                "translation emitted segmentId=${item.segmentId} chunkId=${item.chunkId} delayMs=${item.transcriptToTranslationDelayMs}",
            )
        } else {
            Log.d(TAG, "transcript emitted segmentId=${item.segmentId} chunkId=${item.chunkId} phase=${item.phase}")
        }

        val current = activeCaption
        val matchingQueued = captionQueue.filter { it.segmentId == item.segmentId }
        if (current?.segmentId == item.segmentId) {
            if (current.stage == CaptionStage.Translation && item.stage == CaptionStage.Source) {
                return
            }

            val sourceToTranslation = current.stage == CaptionStage.Source && item.stage == CaptionStage.Translation
            val visibleAt = current.actualShowAtMs ?: maxOf(System.currentTimeMillis(), current.showAtMs)
            val replaceAt = visibleAt + settings.translationGraceMs
            if (sourceToTranslation && settings.showSourceFirst && System.currentTimeMillis() < replaceAt) {
                item.actualShowAtMs = current.actualShowAtMs
                current.pendingReplacement = item
                current.replaceAtMs = replaceAt
            } else {
                item.actualShowAtMs = current.actualShowAtMs
                activeCaption = item
            }
            captionQueue.removeAll { it.segmentId == item.segmentId }
        } else if (item.stage == CaptionStage.Source && matchingQueued.any { it.stage == CaptionStage.Translation }) {
            return
        } else if (item.stage == CaptionStage.Translation && matchingQueued.any { it.stage == CaptionStage.Source }) {
            captionQueue.removeAll { it.segmentId == item.segmentId }
            matchingQueued.filter { it.stage == CaptionStage.Source }.forEach { sourceItem ->
                item.actualShowAtMs = sourceItem.actualShowAtMs
                sourceItem.pendingReplacement = item
                sourceItem.replaceAtMs = sourceItem.showAtMs + settings.translationGraceMs
                captionQueue += sourceItem
            }
        } else {
            captionQueue.removeAll { it.segmentId == item.segmentId }
            captionQueue += item
        }

        captionQueue.sortBy { it.showAtMs }
        while (captionQueue.size > MAX_CAPTION_QUEUE_ITEMS) {
            captionQueue.removeAt(0)
        }
        scheduleCaptionRender()
    }

    private fun renderScheduledCaption() {
        if (!isSessionActive) return
        val now = System.currentTimeMillis()
        val current = activeCaption
        if (current != null && captionQueue.isNotEmpty() && now >= captionQueue.first().showAtMs) {
            val latestReady = captionQueue.lastOrNull { now >= it.showAtMs }
            if (latestReady != null && latestReady.segmentId != current.segmentId) {
                captionQueue.removeAll { it.showAtMs <= latestReady.showAtMs }
                activeCaption = latestReady
            }
        } else {
            while (activeCaption == null && captionQueue.isNotEmpty() && now >= captionQueue.first().showAtMs) {
                val next = captionQueue.removeAt(0)
                if (captionQueue.isNotEmpty() && now >= captionQueue.first().showAtMs) {
                    continue
                }
                activeCaption = next
            }
        }

        val active = activeCaption
        if (active == null) {
            if (captionQueue.isNotEmpty()) scheduleCaptionRender()
            return
        }

        val replacement = active.pendingReplacement
        if (replacement != null && now >= active.replaceAtMs) {
            replacement.actualShowAtMs = active.actualShowAtMs
            activeCaption = replacement
            renderScheduledCaption()
            return
        }

        if (now >= active.showAtMs && active.actualShowAtMs == null) {
            active.actualShowAtMs = now
        }
        val actualShowAt = active.actualShowAtMs ?: active.showAtMs
        val hideAt = maxOf(active.segmentEndMs, actualShowAt + active.minVisibleMs)
        if (now >= active.showAtMs && now < hideAt) {
            overlay?.updateCaption(active.text)
            CaptureRuntimeState.onCaptionDisplayed(active.text)
            scheduleCaptionRender()
            return
        }

        if (now >= hideAt) {
            activeCaption = null
            renderScheduledCaption()
            return
        }

        scheduleCaptionRender()
    }

    private fun scheduleCaptionRender() {
        if (renderLoopScheduled || !isSessionActive) return
        renderLoopScheduled = true
        mainHandler.postDelayed(renderCaptionRunnable, CAPTION_RENDER_INTERVAL_MS)
    }

    private fun clearCaptionIfSafe() {
        mainHandler.post {
            if (!isSessionActive) return@post
            if (activeCaption == null && captionQueue.isEmpty()) {
                overlay?.updateCaption("")
            }
        }
    }

    private fun updateStatus(status: String) {
        mainHandler.post {
            if (!isSessionActive) return@post
            CaptureRuntimeState.onStatusUpdate(status)
            overlay?.updateStatus(status)
            runCatching {
                val manager = getSystemService(NotificationManager::class.java)
                manager.notify(NOTIFICATION_ID, buildNotification(status))
            }
        }
    }

    private fun hasRecordAudioPermission(): Boolean {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun buildNotification(status: String) = NotificationCompat.Builder(this, CHANNEL_ID)
        .setSmallIcon(ai.substream.android.R.drawable.ic_notification)
        .setContentTitle("Sub Stream AI")
        .setContentText(status)
        .setOngoing(true)
        .addAction(
            0,
            "Stop",
            PendingIntent.getService(
                this,
                1,
                Intent(this, CaptureService::class.java).setAction(ACTION_STOP),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            ),
        )
        .build()

    private fun Intent.toSettings(): AppSettings {
        return AppSettings(
            captureSource = CaptureSource.fromWire(getStringExtra(EXTRA_CAPTURE_SOURCE)),
            autoMicFallback = getBooleanExtra(EXTRA_AUTO_MIC_FALLBACK, true),
            engine = EngineMode.fromWire(getStringExtra(EXTRA_ENGINE)),
            backendUrl = getStringExtra(EXTRA_BACKEND_URL) ?: AppSettings().backendUrl,
            mobileToken = getStringExtra(EXTRA_MOBILE_TOKEN) ?: "",
            localModel = getStringExtra(EXTRA_LOCAL_MODEL) ?: "tiny",
            sourceLang = getStringExtra(EXTRA_SOURCE_LANG) ?: "auto",
            targetLang = getStringExtra(EXTRA_TARGET_LANG) ?: "en",
            overlayPosition = OverlayPosition.fromWire(getStringExtra(EXTRA_OVERLAY_POSITION)),
            fontSizeSp = getIntExtra(EXTRA_FONT_SIZE, 28),
            subtitleMode = SubtitleMode.fromWire(getStringExtra(EXTRA_SUBTITLE_MODE)),
            showSourceFirst = getBooleanExtra(EXTRA_SHOW_SOURCE_FIRST, true),
            translationDisplayMode = TranslationDisplayMode.fromWire(getStringExtra(EXTRA_TRANSLATION_DISPLAY_MODE)),
            translationGraceMs = getLongExtra(EXTRA_TRANSLATION_GRACE_MS, 200L).coerceIn(0L, 2_000L),
            translationMode = TranslationMode.fromWire(getStringExtra(EXTRA_TRANSLATION_MODE)),
        )
    }

    private inline fun <reified T> Intent.getParcelableExtraCompat(name: String): T? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getParcelableExtra(name, T::class.java)
        } else {
            @Suppress("DEPRECATION")
            getParcelableExtra(name) as? T
        }
    }

    companion object {
        const val ACTION_START = "ai.substream.android.START_CAPTURE"
        const val ACTION_STOP = "ai.substream.android.STOP_CAPTURE"

        private const val CHANNEL_ID = "substream_capture"
        private const val NOTIFICATION_ID = 7104
        private const val SILENCE_RMS = 0.004f
        private const val VAD_SILENCE_TAIL_MS = 1_600L
        private const val LOCAL_SPEECH_TAIL_MS = 600L
        private const val SILENT_STATUS_THRESHOLD_MS = 4_000L
        private const val CAPTION_RENDER_INTERVAL_MS = 50L
        private const val MAX_CAPTION_QUEUE_ITEMS = 80

        private const val EXTRA_RESULT_CODE = "result_code"
        private const val EXTRA_RESULT_DATA = "result_data"
        private const val EXTRA_CAPTURE_SOURCE = "capture_source"
        private const val EXTRA_AUTO_MIC_FALLBACK = "auto_mic_fallback"
        private const val EXTRA_ENGINE = "engine"
        private const val EXTRA_BACKEND_URL = "backend_url"
        private const val EXTRA_MOBILE_TOKEN = "mobile_token"
        private const val EXTRA_LOCAL_MODEL = "local_model"
        private const val EXTRA_SOURCE_LANG = "source_lang"
        private const val EXTRA_TARGET_LANG = "target_lang"
        private const val EXTRA_OVERLAY_POSITION = "overlay_position"
        private const val EXTRA_FONT_SIZE = "font_size"
        private const val EXTRA_SUBTITLE_MODE = "subtitle_mode"
        private const val EXTRA_SHOW_SOURCE_FIRST = "show_source_first"
        private const val EXTRA_TRANSLATION_DISPLAY_MODE = "translation_display_mode"
        private const val EXTRA_TRANSLATION_GRACE_MS = "translation_grace_ms"
        private const val EXTRA_TRANSLATION_MODE = "translation_mode"
        private const val TAG = "SubStreamCapture"

        fun ensureNotificationChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val manager = context.getSystemService(NotificationManager::class.java)
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Sub Stream AI capture",
                NotificationManager.IMPORTANCE_LOW,
            )
            manager.createNotificationChannel(channel)
        }

        fun start(
            context: Context,
            settings: AppSettings,
            resultCode: Int = 0,
            resultData: Intent? = null,
        ) {
            ensureNotificationChannel(context)
            val intent = Intent(context, CaptureService::class.java)
                .setAction(ACTION_START)
                .putExtra(EXTRA_RESULT_CODE, resultCode)
                .putExtra(EXTRA_CAPTURE_SOURCE, settings.captureSource.wireValue)
                .putExtra(EXTRA_AUTO_MIC_FALLBACK, settings.autoMicFallback)
                .putExtra(EXTRA_ENGINE, settings.engine.wireValue)
                .putExtra(EXTRA_BACKEND_URL, settings.backendUrl)
                .putExtra(EXTRA_MOBILE_TOKEN, settings.mobileToken)
                .putExtra(EXTRA_LOCAL_MODEL, settings.localModel)
                .putExtra(EXTRA_SOURCE_LANG, settings.sourceLang)
                .putExtra(EXTRA_TARGET_LANG, settings.targetLang)
                .putExtra(EXTRA_OVERLAY_POSITION, settings.overlayPosition.wireValue)
                .putExtra(EXTRA_FONT_SIZE, settings.fontSizeSp)
                .putExtra(EXTRA_SUBTITLE_MODE, settings.subtitleMode.wireValue)
                .putExtra(EXTRA_SHOW_SOURCE_FIRST, settings.showSourceFirst)
                .putExtra(EXTRA_TRANSLATION_DISPLAY_MODE, settings.translationDisplayMode.wireValue)
                .putExtra(EXTRA_TRANSLATION_GRACE_MS, settings.translationGraceMs)
                .putExtra(EXTRA_TRANSLATION_MODE, settings.translationMode.wireValue)
            if (resultData != null) {
                intent.putExtra(EXTRA_RESULT_DATA, resultData)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            runCatching {
                context.startService(Intent(context, CaptureService::class.java).setAction(ACTION_STOP))
            }
        }
    }
}

private data class ScheduledCaption(
    val segmentId: String,
    val chunkId: String,
    val phase: String,
    val stage: CaptionStage,
    val text: String,
    val showAtMs: Long,
    val segmentEndMs: Long,
    val minVisibleMs: Long,
    val transcriptToTranslationDelayMs: Long?,
    var actualShowAtMs: Long? = null,
    var pendingReplacement: ScheduledCaption? = null,
    var replaceAtMs: Long = 0L,
)

private fun CaptionUpdate.displayText(settings: AppSettings): String {
    val source = sourceText.ifBlank { if (stage == CaptionStage.Source) text else "" }.trim()
    val translated = translatedText.ifBlank { if (stage == CaptionStage.Translation) text else "" }.trim()
    return if (
        stage == CaptionStage.Translation &&
        settings.translationDisplayMode == TranslationDisplayMode.TranslationDual &&
        source.isNotBlank() &&
        translated.isNotBlank() &&
        source != translated
    ) {
        "$source\n$translated"
    } else {
        translated.ifBlank { source.ifBlank { text.trim() } }
    }
}

private fun CaptionUpdate.toScheduledCaption(settings: AppSettings): ScheduledCaption? {
    val displayText = displayText(settings)
    if (displayText.isBlank()) return null

    val minVisibleMs = readableDurationMs(displayText)
    val startMs = segmentStartTsMs ?: transcriptEmittedAtMs
    val endMs = (segmentEndTsMs ?: (startMs + minVisibleMs)).let {
        if (it <= startMs) startMs + minVisibleMs else it
    }
    val segmentKey = segmentId.ifBlank {
        chunkId.ifBlank { "caption:$transcriptEmittedAtMs" }
    }

    return ScheduledCaption(
        segmentId = segmentKey,
        chunkId = chunkId,
        phase = phase,
        stage = stage,
        text = displayText,
        showAtMs = startMs + subtitleModeDelayMs(settings),
        segmentEndMs = endMs + subtitleModeDelayMs(settings),
        minVisibleMs = minVisibleMs,
        transcriptToTranslationDelayMs = transcriptToTranslationDelayMs,
    )
}

private fun subtitleModeDelayMs(settings: AppSettings): Long {
    return when (settings.subtitleMode) {
        SubtitleMode.Fast -> 0L
        SubtitleMode.Balanced -> 150L
        SubtitleMode.Accurate -> 350L
    }
}

private fun readableDurationMs(text: String): Long {
    val estimated = 900L + (text.trim().length * 45L)
    return estimated.coerceIn(1_200L, 8_000L)
}
