package ai.substream.android.audio

import android.Manifest
import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.util.Log
import androidx.annotation.RequiresPermission
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.max

class MicrophoneAudioCapture(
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

        val candidateSources = listOf(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            MediaRecorder.AudioSource.MIC,
        )
        val candidateRates = if (targetSampleRate == PcmUtils.REALTIME_SAMPLE_RATE) {
            listOf(PcmUtils.SAMPLE_RATE, 48_000, PcmUtils.REALTIME_SAMPLE_RATE)
        } else {
            listOf(targetSampleRate, PcmUtils.SAMPLE_RATE, 48_000).distinct()
        }

        var openedRecord: AudioRecord? = null
        var activeHardwareRate = targetSampleRate
        var readBufferSize = 0
        val errors = mutableListOf<String>()

        outer@ for (source in candidateSources) {
            for (rate in candidateRates) {
                val minBuffer = AudioRecord.getMinBufferSize(
                    rate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                )
                if (minBuffer <= 0) {
                    errors += "src=$source@${rate}Hz: minBuffer=$minBuffer"
                    continue
                }

                val chunkBufferSize = max(minBuffer, (rate / 5) * 2)
                val candidate = runCatching {
                    val format = AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(rate)
                        .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                        .build()
                    AudioRecord.Builder()
                        .setAudioSource(source)
                        .setAudioFormat(format)
                        .setBufferSizeInBytes(chunkBufferSize * 2)
                        .build()
                }.getOrElse { err ->
                    errors += "src=$source@${rate}Hz: ${err.javaClass.simpleName}(${err.message})"
                    null
                } ?: continue

                if (candidate.state != AudioRecord.STATE_INITIALIZED) {
                    errors += "src=$source@${rate}Hz: state=${candidate.state}"
                    candidate.runCatching { release() }
                    continue
                }

                val started = runCatching {
                    candidate.startRecording()
                    candidate.recordingState == AudioRecord.RECORDSTATE_RECORDING
                }.getOrElse { err ->
                    errors += "src=$source@${rate}Hz start: ${err.javaClass.simpleName}(${err.message})"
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
                break@outer
            }
        }

        val record = openedRecord ?: run {
            val detail = errors.joinToString("; ").ifBlank { "no supported mic config" }
            val msg = "Microphone capture failed to initialize ($detail)."
            Log.e(TAG, msg)
            return Result.failure(IllegalStateException(msg))
        }

        audioRecord = record
        val rateNote = if (activeHardwareRate == targetSampleRate) {
            "Listening via microphone (${activeHardwareRate / 1000} kHz)"
        } else {
            "Listening via microphone (${activeHardwareRate / 1000}→${targetSampleRate / 1000} kHz)"
        }
        Log.i(TAG, rateNote)
        onStatus(rateNote)

        job = scope.launch(Dispatchers.IO) {
            val buffer = ByteArray(readBufferSize)
            while (isActive) {
                val read = try {
                    record.read(buffer, 0, buffer.size)
                } catch (err: Throwable) {
                    Log.e(TAG, "Mic AudioRecord read threw", err)
                    onFailure("Microphone read error: ${err.message ?: err.javaClass.simpleName}")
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
                    onFailure("Microphone capture stopped (code $read).")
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
        private const val TAG = "SubStreamMicAudio"
    }
}
