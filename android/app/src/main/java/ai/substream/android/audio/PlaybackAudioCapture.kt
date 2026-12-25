package ai.substream.android.audio

import android.Manifest
import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.util.Log
import androidx.annotation.RequiresPermission
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.max

class PlaybackAudioCapture(
    private val mediaProjection: MediaProjection,
    private val targetSampleRate: Int = PcmUtils.SAMPLE_RATE,
) {
    private var audioRecord: AudioRecord? = null
    private var job: Job? = null

    @SuppressLint("MissingPermission")
    @RequiresPermission(Manifest.permission.RECORD_AUDIO)
    fun start(
        scope: CoroutineScope,
        onAudio: suspend (ByteArray, Long) -> Unit,
        onStatus: (String) -> Unit,
        onFailure: (String) -> Unit = onStatus,
    ): Result<Int> {
        stop()

        val captureConfig = runCatching {
            AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .build()
        }.getOrElse { err ->
            val msg = "Audio playback capture config failed: ${err.message ?: err.javaClass.simpleName}"
            Log.e(TAG, msg, err)
            return Result.failure(IllegalStateException(msg, err))
        }

        val candidateRates = candidateSampleRates(targetSampleRate)
        var openedRecord: AudioRecord? = null
        var activeHardwareRate = targetSampleRate
        var readBufferSize = 0
        val errors = mutableListOf<String>()

        for (rate in candidateRates) {
            val minBuffer = AudioRecord.getMinBufferSize(
                rate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
            )
            if (minBuffer <= 0) {
                errors += "${rate}Hz: minBuffer=$minBuffer"
                continue
            }

            val chunkBufferSize = max(minBuffer, (rate / 5) * 2)
            val candidate = runCatching {
                val audioFormat = AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(rate)
                    .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                    .build()
                AudioRecord.Builder()
                    .setAudioPlaybackCaptureConfig(captureConfig)
                    .setAudioFormat(audioFormat)
                    .setBufferSizeInBytes(chunkBufferSize * 2)
                    .build()
            }.getOrElse { err ->
                errors += "${rate}Hz: ${err.javaClass.simpleName}(${err.message})"
                null
            } ?: continue

            if (candidate.state != AudioRecord.STATE_INITIALIZED) {
                errors += "${rate}Hz: state=${candidate.state}"
                candidate.runCatching { release() }
                continue
            }

            val started = runCatching {
                candidate.startRecording()
                candidate.recordingState == AudioRecord.RECORDSTATE_RECORDING
            }.getOrElse { err ->
                errors += "${rate}Hz start: ${err.javaClass.simpleName}(${err.message})"
                false
            }

            if (!started) {
                candidate.runCatching { stop() }
                candidate.runCatching { release() }
                continue
            }

            openedRecord = candidate
            activeHardwareRate = rate
            readBufferSize = chunkBufferSize
            break
        }

        val record = openedRecord ?: run {
            val detail = errors.joinToString("; ").ifBlank { "no supported sample rate" }
            val msg = "Phone audio capture could not initialize ($detail)."
            Log.e(TAG, msg)
            return Result.failure(IllegalStateException(msg))
        }

        audioRecord = record
        val rateNote = if (activeHardwareRate == targetSampleRate) {
            "Capturing phone audio (${activeHardwareRate / 1000} kHz)"
        } else {
            "Capturing phone audio (${activeHardwareRate / 1000}→${targetSampleRate / 1000} kHz)"
        }
        Log.i(TAG, rateNote)
        onStatus(rateNote)

        job = scope.launch(Dispatchers.IO) {
            val buffer = ByteArray(readBufferSize)
            while (isActive) {
                val read = try {
                    record.read(buffer, 0, buffer.size)
                } catch (err: Throwable) {
                    Log.e(TAG, "AudioRecord read threw", err)
                    onFailure("Phone audio read error: ${err.message ?: err.javaClass.simpleName}")
                    break
                }
                if (read > 0) {
                    val raw = buffer.copyOf(read)
                    val pcm = if (activeHardwareRate == targetSampleRate) {
                        raw
                    } else {
                        PcmUtils.resamplePcm16(raw, activeHardwareRate, targetSampleRate)
                    }
                    if (pcm.isNotEmpty()) {
                        onAudio(pcm, System.currentTimeMillis())
                    }
                } else if (
                    read == AudioRecord.ERROR_INVALID_OPERATION ||
                    read == AudioRecord.ERROR_DEAD_OBJECT ||
                    read == AudioRecord.ERROR_BAD_VALUE
                ) {
                    onFailure("Phone audio capture stopped by system/app (code $read).")
                    break
                }
            }
        }

        return Result.success(activeHardwareRate)
    }

    fun stop() {
        job?.cancel()
        job = null
        audioRecord?.runCatching {
            if (recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                stop()
            }
        }
        audioRecord?.runCatching { release() }
        audioRecord = null
    }

    companion object {
        private const val TAG = "SubStreamPlaybackAudio"

        fun candidateSampleRates(targetSampleRate: Int): List<Int> {
            return if (targetSampleRate == PcmUtils.REALTIME_SAMPLE_RATE) {
                listOf(48_000, PcmUtils.SAMPLE_RATE, PcmUtils.REALTIME_SAMPLE_RATE)
            } else {
                listOf(targetSampleRate, PcmUtils.SAMPLE_RATE, 48_000).distinct()
            }
        }
    }
}
