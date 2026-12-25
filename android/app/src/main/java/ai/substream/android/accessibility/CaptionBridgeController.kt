package ai.substream.android.accessibility

import ai.substream.android.data.AppSettings
import ai.substream.android.data.TranslationDisplayMode
import ai.substream.android.net.BackendTranslator
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class CaptionBridgeController(
    private val scope: CoroutineScope,
    private val onDisplayText: (String) -> Unit,
    private val onStatus: (String) -> Unit,
    private val translatorFactory: (AppSettings) -> BackendTranslator = { BackendTranslator(it) },
) {
    private var translateJob: Job? = null
    private var lastObservedText: String = ""
    private var lastSubmittedText: String = ""
    private val recentSegments = ArrayDeque<String>()
    private val cache = object : LinkedHashMap<String, String>(MAX_CACHE_SIZE + 1, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?): Boolean {
            return size > MAX_CACHE_SIZE
        }
    }

    fun onCaptionObserved(rawCaption: String, settings: AppSettings) {
        val cleaned = rawCaption.trim()
        if (cleaned.isBlank() || cleaned == lastObservedText) return

        val previous = lastObservedText
        lastObservedText = cleaned

        if (previous.isNotBlank() && !cleaned.startsWith(previous) && !previous.startsWith(cleaned)) {
            rememberSegment(previous)
        }

        if (settings.showSourceFirst) {
            onDisplayText(cleaned)
        }

        if (settings.targetLang.equals(settings.sourceLang, ignoreCase = true) && settings.sourceLang != "auto") {
            onDisplayText(cleaned)
            return
        }

        val cacheKey = cacheKeyFor(cleaned, settings)
        val cached = synchronized(cache) { cache[cacheKey] }
        if (cached != null) {
            onDisplayText(formatCaption(cleaned, cached, settings))
            return
        }

        if (settings.normalizedTranslateUrl() == null) {
            onStatus("Invalid backend URL for Caption Bridge translation.")
            return
        }

        val debounceMs = if (endsWithSentenceBoundary(cleaned)) FAST_DEBOUNCE_MS else NORMAL_DEBOUNCE_MS
        translateJob?.cancel()
        translateJob = scope.launch(Dispatchers.IO) {
            delay(debounceMs)
            if (cleaned == lastSubmittedText) return@launch
            lastSubmittedText = cleaned

            val contextSnapshot = synchronized(recentSegments) { recentSegments.toList() }
            runCatching {
                translatorFactory(settings).translate(cleaned, contextSnapshot)
            }.onSuccess { translated ->
                val result = translated.trim()
                if (result.isBlank()) return@onSuccess
                synchronized(cache) { cache[cacheKey] = result }
                if (lastObservedText == cleaned || lastObservedText.startsWith(cleaned)) {
                    onDisplayText(formatCaption(cleaned, result, settings))
                }
            }.onFailure { err ->
                onStatus("Caption Bridge translate failed: ${err.message ?: err.javaClass.simpleName}")
            }
        }
    }

    fun reset() {
        translateJob?.cancel()
        translateJob = null
        lastObservedText = ""
        lastSubmittedText = ""
        synchronized(recentSegments) { recentSegments.clear() }
    }

    private fun rememberSegment(segment: String) {
        val trimmed = segment.trim().take(300)
        if (trimmed.isBlank()) return
        synchronized(recentSegments) {
            if (recentSegments.lastOrNull() == trimmed) return
            recentSegments.addLast(trimmed)
            while (recentSegments.size > 2) {
                recentSegments.removeFirst()
            }
        }
    }

    private fun cacheKeyFor(text: String, settings: AppSettings): String {
        return "${settings.sourceLang}|${settings.targetLang}|${settings.translationMode.wireValue}|$text"
    }

    private fun formatCaption(source: String, translated: String, settings: AppSettings): String {
        return if (
            settings.translationDisplayMode == TranslationDisplayMode.TranslationDual &&
            source.isNotBlank() &&
            translated.isNotBlank() &&
            source != translated
        ) {
            "$source\n$translated"
        } else {
            translated.ifBlank { source }
        }
    }

    private fun endsWithSentenceBoundary(text: String): Boolean {
        val last = text.lastOrNull() ?: return false
        return last in SENTENCE_ENDINGS
    }

    companion object {
        private const val FAST_DEBOUNCE_MS = 90L
        private const val NORMAL_DEBOUNCE_MS = 320L
        private const val MAX_CACHE_SIZE = 64
        private val SENTENCE_ENDINGS = setOf('.', '?', '!', '。', '？', '！')
    }
}
