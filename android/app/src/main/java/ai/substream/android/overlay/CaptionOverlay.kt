package ai.substream.android.overlay

import ai.substream.android.data.AppSettings
import ai.substream.android.data.OverlayPosition
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.os.Build
import android.util.Log
import android.view.Display
import android.view.Gravity
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.TextView

class CaptionOverlay(context: Context) {
    private val overlayContext: Context = createVisualOverlayContext(context.applicationContext)
    private val windowManager: WindowManager = overlayContext.getSystemService(WindowManager::class.java)
    private var container: FrameLayout? = null
    private var textView: TextView? = null
    private var params: WindowManager.LayoutParams? = null

    fun show(settings: AppSettings, initialText: String = "Sub Stream AI is listening...") {
        if (container != null && textView != null) {
            updateStyle(settings)
            return
        }

        val density = overlayContext.resources.displayMetrics.density
        val horizontalMarginPx = (16f * density).toInt()
        val padHorizontalPx = (18f * density).toInt()
        val padVerticalPx = (12f * density).toInt()

        val background = GradientDrawable().apply {
            setColor(Color.argb(215, 0, 0, 0))
            cornerRadius = 18f * density
        }

        val captionText = TextView(overlayContext).apply {
            text = initialText
            textSize = settings.fontSizeSp.toFloat()
            setTextColor(Color.WHITE)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            maxLines = 4
            setPadding(padHorizontalPx, padVerticalPx, padHorizontalPx, padVerticalPx)
            this.background = background
        }

        val wrapper = FrameLayout(overlayContext).apply {
            setPadding(horizontalMarginPx, 0, horizontalMarginPx, 0)
            addView(
                captionText,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    Gravity.CENTER_HORIZONTAL,
                ),
            )
        }

        val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val layoutParams = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = gravityFor(settings.overlayPosition)
            x = 0
            y = (48f * density).toInt()
        }

        windowManager.addView(wrapper, layoutParams)
        container = wrapper
        textView = captionText
        params = layoutParams
    }

    fun updateStyle(settings: AppSettings) {
        val view = textView ?: return
        val wrapper = container ?: return
        view.textSize = settings.fontSizeSp.toFloat()
        params?.let {
            it.gravity = gravityFor(settings.overlayPosition)
            if (wrapper.isAttachedToWindow) {
                runCatching { windowManager.updateViewLayout(wrapper, it) }
                    .onFailure { err -> Log.w(TAG, "updateViewLayout failed", err) }
            }
        }
    }

    fun updateCaption(text: String) {
        textView?.text = text.ifBlank { "..." }
    }

    fun updateStatus(status: String) {
        textView?.text = status
    }

    fun hide() {
        container?.let { view ->
            runCatching {
                if (view.isAttachedToWindow) {
                    windowManager.removeViewImmediate(view)
                } else {
                    windowManager.removeView(view)
                }
            }.onFailure { err -> Log.w(TAG, "removeView failed", err) }
        }
        container = null
        textView = null
        params = null
    }

    private fun gravityFor(position: OverlayPosition): Int {
        return when (position) {
            OverlayPosition.Top -> Gravity.TOP or Gravity.CENTER_HORIZONTAL
            OverlayPosition.Bottom -> Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
        }
    }

    companion object {
        private const val TAG = "SubStreamOverlay"

        private fun createVisualOverlayContext(appContext: Context): Context {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return appContext
            return runCatching {
                val displayManager = appContext.getSystemService(DisplayManager::class.java)
                val display = displayManager?.getDisplay(Display.DEFAULT_DISPLAY)
                if (display != null) {
                    appContext
                        .createDisplayContext(display)
                        .createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null)
                } else {
                    appContext
                }
            }.getOrElse { err ->
                Log.w(TAG, "Falling back to appContext for overlay", err)
                appContext
            }
        }
    }
}
