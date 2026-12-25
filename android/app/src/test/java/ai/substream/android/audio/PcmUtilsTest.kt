package ai.substream.android.audio

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class PcmUtilsTest {
    private fun shortsToLeBytes(vararg samples: Short): ByteArray {
        val out = ByteArray(samples.size * 2)
        samples.forEachIndexed { index, sample ->
            val v = sample.toInt()
            out[index * 2] = (v and 0xff).toByte()
            out[index * 2 + 1] = ((v shr 8) and 0xff).toByte()
        }
        return out
    }

    private fun leBytesToShorts(bytes: ByteArray): ShortArray {
        val count = bytes.size / 2
        return ShortArray(count) { i ->
            val lo = bytes[i * 2].toInt() and 0xff
            val hi = bytes[i * 2 + 1].toInt()
            ((hi shl 8) or lo).toShort()
        }
    }

    @Test
    fun resampleReturnsSameBytesWhenRatesMatch() {
        val input = shortsToLeBytes(100, -200, 300, -400)
        val output = PcmUtils.resamplePcm16(input, 16_000, 16_000)
        assertArrayEquals(input, output)
    }

    @Test
    fun resample48kTo24kDecimatesByAveragingPairs() {
        val input = shortsToLeBytes(1000, 2000, -1000, -3000, 4000, 4000)
        val output = leBytesToShorts(PcmUtils.resamplePcm16(input, 48_000, 24_000))
        assertEquals(3, output.size)
        assertEquals(1500.toShort(), output[0])
        assertEquals((-2000).toShort(), output[1])
        assertEquals(4000.toShort(), output[2])
    }

    @Test
    fun resample48kTo16kDecimatesByThree() {
        val input = shortsToLeBytes(300, 600, 900, -300, -600, -900)
        val output = leBytesToShorts(PcmUtils.resamplePcm16(input, 48_000, 16_000))
        assertEquals(2, output.size)
        assertEquals(600.toShort(), output[0])
        assertEquals((-600).toShort(), output[1])
    }

    @Test
    fun resample16kTo24kInterpolatesExpectedLengthAndAmplitude() {
        val input = shortsToLeBytes(0, 1000, 2000, 3000)
        val output = leBytesToShorts(PcmUtils.resamplePcm16(input, 16_000, 24_000))
        assertEquals(6, output.size)
        assertEquals(0.toShort(), output[0])
        assertTrue(abs(output[1].toInt() - 666) <= 2)
        assertEquals(3000.toShort(), output.last())
    }

    @Test
    fun rmsHandlesSilenceAndSignal() {
        val silence = shortsToLeBytes(0, 0, 0, 0)
        val loud = shortsToLeBytes(16_384, -16_384, 16_384, -16_384)
        assertEquals(0f, PcmUtils.rms(silence), 0.0001f)
        assertTrue(PcmUtils.rms(loud) > 0.45f)
    }
}
