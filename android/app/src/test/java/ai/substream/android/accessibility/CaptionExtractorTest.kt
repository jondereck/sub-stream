package ai.substream.android.accessibility

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CaptionExtractorTest {
    @Test
    fun extractsLatestSamsungVoiceCaptioningSourceAndIgnoresTranslationAndChrome() {
        val tree = CaptionNode(
            viewId = "com.samsung.android.subtitles:id/window_container",
            className = "androidx.constraintlayout.widget.ConstraintLayout",
            children = listOf(
                CaptionNode(
                    viewId = CaptionExtractor.SAMSUNG_CLEAR_BUTTON_ID,
                    className = "android.widget.TextView",
                    text = "Clear all captions",
                ),
                CaptionNode(
                    viewId = CaptionExtractor.SAMSUNG_RECYCLER_VIEW_ID,
                    className = "androidx.recyclerview.widget.RecyclerView",
                    children = listOf(
                        CaptionNode(
                            className = "android.widget.LinearLayout",
                            children = listOf(
                                CaptionNode(
                                    viewId = CaptionExtractor.SAMSUNG_TRANSLATE_VIEW_ID,
                                    className = "com.samsung.android.subtitles.view.common.widget.FlexibleTextView",
                                    text = "Earlier translated line",
                                ),
                                CaptionNode(
                                    viewId = CaptionExtractor.SAMSUNG_SOURCE_VIEW_ID,
                                    className = "com.samsung.android.subtitles.view.common.widget.FlexibleTextView",
                                    text = "おはようございます",
                                ),
                            ),
                        ),
                        CaptionNode(
                            className = "android.widget.LinearLayout",
                            children = listOf(
                                CaptionNode(
                                    viewId = CaptionExtractor.SAMSUNG_TRANSLATE_VIEW_ID,
                                    className = "com.samsung.android.subtitles.view.common.widget.FlexibleTextView",
                                    text = "Samsung own translation",
                                ),
                                CaptionNode(
                                    viewId = CaptionExtractor.SAMSUNG_SOURCE_VIEW_ID,
                                    className = "com.samsung.android.subtitles.view.common.widget.FlexibleTextView",
                                    text = "今日はいい天気ですね",
                                ),
                            ),
                        ),
                    ),
                ),
            ),
        )

        val extracted = CaptionExtractor.extract(CaptionExtractor.SAMSUNG_SUBTITLES_PACKAGE, listOf(tree))
        assertEquals("今日はいい天気ですね", extracted)
    }

    @Test
    fun ignoresSamsungListeningPlaceholder() {
        val tree = CaptionNode(
            viewId = CaptionExtractor.SAMSUNG_SOURCE_VIEW_ID,
            className = "com.samsung.android.subtitles.view.common.widget.FlexibleTextView",
            text = "Listening",
        )
        assertNull(CaptionExtractor.extract(CaptionExtractor.SAMSUNG_SUBTITLES_PACKAGE, listOf(tree)))
    }

    @Test
    fun extractsGoogleLiveCaptionLatestLines() {
        val tree = CaptionNode(
            viewId = CaptionExtractor.GOOGLE_CAPTION_VIEW_ID,
            className = "android.widget.TextView",
            text = "Line one old\nLine two recent\nLine three latest",
        )
        val extracted = CaptionExtractor.extract(CaptionExtractor.GOOGLE_LIVE_CAPTION_PACKAGE, listOf(tree))
        assertEquals("Line two recent Line three latest", extracted)
    }

    @Test
    fun ignoresUnsupportedPackages() {
        val tree = CaptionNode(className = "android.widget.TextView", text = "Hello")
        assertNull(CaptionExtractor.extract("com.example.other", listOf(tree)))
    }
}
