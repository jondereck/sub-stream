package ai.substream.android.accessibility

data class CaptionNode(
    val viewId: String? = null,
    val className: String? = null,
    val text: String? = null,
    val children: List<CaptionNode> = emptyList(),
)

object CaptionExtractor {
    const val SAMSUNG_SUBTITLES_PACKAGE = "com.samsung.android.subtitles"
    const val GOOGLE_LIVE_CAPTION_PACKAGE = "com.google.android.as"

    const val SAMSUNG_SOURCE_VIEW_ID = "com.samsung.android.subtitles:id/subtitles_content"
    const val SAMSUNG_TRANSLATE_VIEW_ID = "com.samsung.android.subtitles:id/translate_content"
    const val SAMSUNG_RECYCLER_VIEW_ID = "com.samsung.android.subtitles:id/subtitles_recyclerview"
    const val SAMSUNG_CLEAR_BUTTON_ID = "com.samsung.android.subtitles:id/clear_subtitles"

    const val GOOGLE_CAPTION_VIEW_ID = "com.google.android.as:id/captions_text"

    val SUPPORTED_PACKAGES = setOf(
        SAMSUNG_SUBTITLES_PACKAGE,
        GOOGLE_LIVE_CAPTION_PACKAGE,
    )

    private val IGNORED_SAMSUNG_TEXTS = setOf(
        "listening",
        "listening...",
        "clear all captions",
        "voice captioning",
        "clean subtitles",
        "settings",
    )

    private val IGNORED_GOOGLE_TEXTS = setOf(
        "live caption",
        "english",
        "sound",
        "captions",
    )

    fun extract(packageName: String?, roots: List<CaptionNode>): String? {
        if (roots.isEmpty()) return null
        return when (packageName) {
            SAMSUNG_SUBTITLES_PACKAGE -> extractSamsungVoiceCaptioning(roots)
            GOOGLE_LIVE_CAPTION_PACKAGE -> extractGoogleLiveCaption(roots)
            else -> null
        }
    }

    private fun extractSamsungVoiceCaptioning(roots: List<CaptionNode>): String? {
        val exactMatches = mutableListOf<String>()
        roots.forEach { root ->
            walk(root) { node ->
                if (node.viewId == SAMSUNG_SOURCE_VIEW_ID) {
                    cleanText(node.text)
                        ?.takeIf { !isIgnoredSamsungChrome(it) }
                        ?.let { exactMatches += it }
                }
            }
        }
        if (exactMatches.isNotEmpty()) {
            return exactMatches.last()
        }

        // Fallback if Samsung renames subtitles_content in a future One UI update:
        // inspect TextViews inside subtitles_recyclerview (or root) while skipping translate_content.
        val scopedRoots = mutableListOf<CaptionNode>()
        roots.forEach { root ->
            walk(root) { node ->
                if (node.viewId == SAMSUNG_RECYCLER_VIEW_ID) {
                    scopedRoots += node
                }
            }
        }
        val searchRoots = scopedRoots.ifEmpty { roots }
        val fallbackTexts = mutableListOf<String>()
        searchRoots.forEach { root ->
            walk(root) { node ->
                if (node.viewId == SAMSUNG_TRANSLATE_VIEW_ID || node.viewId == SAMSUNG_CLEAR_BUTTON_ID) {
                    return@walk
                }
                if (isTextLikeClass(node.className)) {
                    cleanText(node.text)
                        ?.takeIf { !isIgnoredSamsungChrome(it) }
                        ?.let { fallbackTexts += it }
                }
            }
        }
        return fallbackTexts.lastOrNull()
    }

    private fun extractGoogleLiveCaption(roots: List<CaptionNode>): String? {
        val exactMatches = mutableListOf<String>()
        roots.forEach { root ->
            walk(root) { node ->
                if (node.viewId == GOOGLE_CAPTION_VIEW_ID) {
                    extractRecentLines(node.text)
                        ?.takeIf { !isIgnoredGoogleChrome(it) }
                        ?.let { exactMatches += it }
                }
            }
        }
        if (exactMatches.isNotEmpty()) {
            return exactMatches.last()
        }

        val fallback = mutableListOf<String>()
        roots.forEach { root ->
            walk(root) { node ->
                if (isTextLikeClass(node.className)) {
                    extractRecentLines(node.text)
                        ?.takeIf { !isIgnoredGoogleChrome(it) }
                        ?.let { fallback += it }
                }
            }
        }
        return fallback.maxByOrNull { it.length }
    }

    private fun walk(node: CaptionNode, visit: (CaptionNode) -> Unit) {
        visit(node)
        node.children.forEach { child -> walk(child, visit) }
    }

    private fun isTextLikeClass(className: String?): Boolean {
        if (className.isNullOrBlank()) return false
        return className.endsWith("TextView") || className.contains("FlexibleTextView")
    }

    private fun cleanText(raw: String?): String? {
        val normalized = raw
            ?.replace(Regex("\\s+"), " ")
            ?.trim()
            .orEmpty()
        return normalized.takeIf { it.isNotBlank() }
    }

    private fun extractRecentLines(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val lines = raw.lines()
            .mapNotNull { cleanText(it) }
            .filterNot { isIgnoredGoogleChrome(it) }
        if (lines.isEmpty()) return null
        return lines.takeLast(2).joinToString(" ").takeLast(240).trim().takeIf { it.isNotBlank() }
    }

    private fun isIgnoredSamsungChrome(text: String): Boolean {
        return text.lowercase() in IGNORED_SAMSUNG_TEXTS
    }

    private fun isIgnoredGoogleChrome(text: String): Boolean {
        return text.lowercase() in IGNORED_GOOGLE_TEXTS
    }
}
