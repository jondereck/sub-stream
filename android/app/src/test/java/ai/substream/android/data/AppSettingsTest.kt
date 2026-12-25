package ai.substream.android.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AppSettingsTest {
    @Test
    fun parsesCaptureSourceWireValues() {
        assertEquals(CaptureSource.PhoneAudio, CaptureSource.fromWire("phone_audio"))
        assertEquals(CaptureSource.Microphone, CaptureSource.fromWire("microphone"))
        assertEquals(CaptureSource.CaptionBridge, CaptureSource.fromWire("caption_bridge"))
        assertEquals(CaptureSource.PhoneAudio, CaptureSource.fromWire("unknown"))
    }

    @Test
    fun normalizesWebSocketAndTranslateUrls() {
        val bare = AppSettings(backendUrl = "192.168.1.25:8765")
        assertEquals("ws://192.168.1.25:8765/ws", bare.normalizedWebSocketUrl())
        assertEquals("http://192.168.1.25:8765/translate", bare.normalizedTranslateUrl())

        val secure = AppSettings(backendUrl = "https://sub.example.com/ws")
        assertEquals("wss://sub.example.com/ws", secure.normalizedWebSocketUrl())
        assertEquals("https://sub.example.com/translate", secure.normalizedTranslateUrl())

        val spaced = AppSettings(backendUrl = "  ws://192.168.1.10:8765/ws  ")
        assertEquals("ws://192.168.1.10:8765/ws", spaced.normalizedWebSocketUrl())
        assertEquals("http://192.168.1.10:8765/translate", spaced.normalizedTranslateUrl())
    }

    @Test
    fun rejectsMalformedBackendUrls() {
        assertNull(AppSettings(backendUrl = "").normalizedWebSocketUrl())
        assertNull(AppSettings(backendUrl = "ws://bad host:8765/ws").normalizedWebSocketUrl())
        assertNull(AppSettings(backendUrl = "ftp://192.168.1.10/ws").normalizedWebSocketUrl())
    }
}
