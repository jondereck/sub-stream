package ai.substream.android.audio

import kotlin.math.min
import kotlin.math.sqrt

object PcmUtils {
    const val SAMPLE_RATE = 16_000
    const val REALTIME_SAMPLE_RATE = 24_000
    private const val BYTES_PER_SAMPLE = 2

    fun rms(pcm16Le: ByteArray, size: Int = pcm16Le.size): Float {
        val sampleCount = size / BYTES_PER_SAMPLE
        if (sampleCount == 0) return 0f

        var sum = 0.0
        var index = 0
        repeat(sampleCount) {
            val lo = pcm16Le[index].toInt() and 0xff
            val hi = pcm16Le[index + 1].toInt()
            val sample = ((hi shl 8) or lo).toShort().toFloat() / Short.MAX_VALUE
            sum += sample * sample
            index += BYTES_PER_SAMPLE
        }
        return sqrt(sum / sampleCount).toFloat()
    }

    fun toFloatSamples(pcm16Le: ByteArray, size: Int = pcm16Le.size): FloatArray {
        val sampleCount = size / BYTES_PER_SAMPLE
        val out = FloatArray(sampleCount)
        var source = 0
        for (i in 0 until sampleCount) {
            val lo = pcm16Le[source].toInt() and 0xff
            val hi = pcm16Le[source + 1].toInt()
            out[i] = ((hi shl 8) or lo).toShort().toFloat() / Short.MAX_VALUE
            source += BYTES_PER_SAMPLE
        }
        return out
    }

    fun appendBytes(current: ByteArray, incoming: ByteArray, maxBytes: Int): ByteArray {
        if (incoming.isEmpty()) return current
        val merged = current + incoming
        if (merged.size <= maxBytes) return merged
        return merged.copyOfRange(merged.size - min(merged.size, maxBytes), merged.size)
    }

    fun resamplePcm16(pcm16Le: ByteArray, fromRate: Int, toRate: Int): ByteArray {
        if (pcm16Le.size < BYTES_PER_SAMPLE || fromRate <= 0 || toRate <= 0 || fromRate == toRate) {
            return pcm16Le
        }

        val inSamples = pcm16Le.size / BYTES_PER_SAMPLE
        if (inSamples <= 0) return ByteArray(0)

        if (fromRate > toRate && fromRate % toRate == 0) {
            val factor = fromRate / toRate
            val outSamples = inSamples / factor
            if (outSamples <= 0) return ByteArray(0)
            val out = ByteArray(outSamples * BYTES_PER_SAMPLE)
            for (i in 0 until outSamples) {
                var sum = 0
                val base = i * factor
                for (k in 0 until factor) {
                    sum += readSample(pcm16Le, base + k)
                }
                writeSample(out, i, sum / factor)
            }
            return out
        }

        val outSamples = ((inSamples.toLong() * toRate) / fromRate).toInt().coerceAtLeast(1)
        val out = ByteArray(outSamples * BYTES_PER_SAMPLE)
        val ratio = fromRate.toDouble() / toRate.toDouble()
        for (i in 0 until outSamples) {
            val srcPos = i * ratio
            val idx0 = srcPos.toInt().coerceIn(0, inSamples - 1)
            val idx1 = (idx0 + 1).coerceIn(0, inSamples - 1)
            val frac = srcPos - idx0
            val s0 = readSample(pcm16Le, idx0)
            val s1 = readSample(pcm16Le, idx1)
            val sample = (s0 + ((s1 - s0) * frac)).toInt()
            writeSample(out, i, sample)
        }
        return out
    }

    private fun readSample(pcm16Le: ByteArray, sampleIndex: Int): Int {
        val byteIndex = sampleIndex * BYTES_PER_SAMPLE
        val lo = pcm16Le[byteIndex].toInt() and 0xff
        val hi = pcm16Le[byteIndex + 1].toInt()
        return ((hi shl 8) or lo).toShort().toInt()
    }

    private fun writeSample(target: ByteArray, sampleIndex: Int, value: Int) {
        val clamped = value.coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt())
        val byteIndex = sampleIndex * BYTES_PER_SAMPLE
        target[byteIndex] = (clamped and 0xff).toByte()
        target[byteIndex + 1] = ((clamped shr 8) and 0xff).toByte()
    }
}
