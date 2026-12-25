package ai.substream.android.data

import java.net.URI

enum class CaptureSource(val wireValue: String) {
    PhoneAudio("phone_audio"),
    Microphone("microphone"),
    CaptionBridge("caption_bridge");

    companion object {
        fun fromWire(value: String?) = entries.firstOrNull { it.wireValue == value } ?: PhoneAudio
    }
}

enum class EngineMode(val wireValue: String) {
    CloudRealtime("cloud-realtime"),
    RealtimeTranslate("realtime-translate"),
    LocalWhisper("local-whisper");

    companion object {
        fun fromWire(value: String?) = entries.firstOrNull { it.wireValue == value } ?: CloudRealtime
    }
}

enum class OverlayPosition(val wireValue: String) {
    Top("top"),
    Bottom("bottom");

    companion object {
        fun fromWire(value: String?) = entries.firstOrNull { it.wireValue == value } ?: Bottom
    }
}

enum class SubtitleMode(val wireValue: String) {
    Fast("fast"),
    Balanced("balanced"),
    Accurate("accurate");

    val partialTranslationEnabled: Boolean
        get() = this != Accurate

    companion object {
        fun fromWire(value: String?) = when (value?.lowercase()) {
            "fast" -> Fast
            "stable", "accurate" -> Accurate
            else -> Balanced
        }
    }
}

enum class TranslationDisplayMode(val wireValue: String) {
    TranslationReplace("translation_replace"),
    TranslationDual("translation_dual");

    companion object {
        fun fromWire(value: String?) = when (value?.lowercase()) {
            "translation_dual" -> TranslationDual
            else -> TranslationReplace
        }
    }
}

enum class TranslationMode(val wireValue: String) {
    Auto("auto"),
    FilipinoEnglish("filipino_english");

    companion object {
        fun fromWire(value: String?) = when (value?.lowercase()?.replace("-", "_")) {
            "filipino_english" -> FilipinoEnglish
            else -> Auto
        }
    }
}

enum class CaptionStage {
    Source,
    Translation;

    companion object {
        fun fromWire(stage: String?, phase: String?) = when {
            stage.equals("translation", ignoreCase = true) -> Translation
            phase.orEmpty().startsWith("translated", ignoreCase = true) -> Translation
            else -> Source
        }
    }
}

data class CaptionUpdate(
    val text: String,
    val sourceText: String = text,
    val translatedText: String = "",
    val segmentId: String = "",
    val chunkId: String = "",
    val stage: CaptionStage = CaptionStage.Source,
    val phase: String = "",
    val receivedAtMs: Long? = null,
    val segmentStartTsMs: Long? = null,
    val segmentEndTsMs: Long? = null,
    val transcriptEmittedAtMs: Long = System.currentTimeMillis(),
    val translationEmittedAtMs: Long? = null,
    val transcriptToTranslationDelayMs: Long? = null,
)

data class AppSettings(
    val captureSource: CaptureSource = CaptureSource.PhoneAudio,
    val autoMicFallback: Boolean = true,
    val engine: EngineMode = EngineMode.CloudRealtime,
    val backendUrl: String = "ws://192.168.1.10:8765/ws",
    val mobileToken: String = "",
    val localModel: String = "tiny",
    val sourceLang: String = "auto",
    val targetLang: String = "en",
    val overlayPosition: OverlayPosition = OverlayPosition.Bottom,
    val fontSizeSp: Int = 28,
    val subtitleMode: SubtitleMode = SubtitleMode.Balanced,
    val showSourceFirst: Boolean = true,
    val translationDisplayMode: TranslationDisplayMode = TranslationDisplayMode.TranslationReplace,
    val translationGraceMs: Long = 200L,
    val translationMode: TranslationMode = TranslationMode.Auto,
) {
    fun normalizedWebSocketUrl(): String? {
        val raw = backendUrl.trim()
        if (raw.isEmpty() || raw.any { it.isWhitespace() }) return null

        val withScheme = when {
            raw.startsWith("ws://", ignoreCase = true) -> "ws://" + raw.substring(5)
            raw.startsWith("wss://", ignoreCase = true) -> "wss://" + raw.substring(6)
            raw.startsWith("http://", ignoreCase = true) -> "ws://" + raw.substring(7)
            raw.startsWith("https://", ignoreCase = true) -> "wss://" + raw.substring(8)
            raw.contains("://") -> return null
            else -> "ws://$raw"
        }

        val parsed = runCatching { URI(withScheme) }.getOrNull() ?: return null
        val host = parsed.host?.takeIf { it.isNotBlank() } ?: return null
        val scheme = parsed.scheme?.lowercase() ?: return null
        if (scheme != "ws" && scheme != "wss") return null

        val rawPath = parsed.rawPath.orEmpty()
        val normalizedPath = when {
            rawPath.isBlank() || rawPath == "/" -> "/ws"
            else -> rawPath
        }
        val portPart = if (parsed.port > 0) ":${parsed.port}" else ""
        val queryPart = parsed.rawQuery?.let { "?$it" }.orEmpty()
        return "$scheme://$host$portPart$normalizedPath$queryPart"
    }

    fun normalizedTranslateUrl(): String? {
        val wsUrl = normalizedWebSocketUrl() ?: return null
        val httpBase = when {
            wsUrl.startsWith("wss://") -> "https://" + wsUrl.substring(6)
            wsUrl.startsWith("ws://") -> "http://" + wsUrl.substring(5)
            else -> return null
        }
        val withoutQuery = httpBase.substringBefore('?')
        return when {
            withoutQuery.endsWith("/translate") -> withoutQuery
            withoutQuery.endsWith("/ws") -> withoutQuery.removeSuffix("/ws") + "/translate"
            withoutQuery.endsWith("/") -> withoutQuery + "translate"
            else -> "$withoutQuery/translate"
        }
    }

    val translateUrl: String
        get() = normalizedTranslateUrl().orEmpty()
}
