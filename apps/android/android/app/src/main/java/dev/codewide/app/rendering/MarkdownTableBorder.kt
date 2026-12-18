package dev.codewide.app.rendering

import android.graphics.Canvas
import android.graphics.Paint

/** Straight edges and four bounded arcs avoid a table-sized GPU path when scrolling. */
internal fun drawMarkdownTableBorder(
  canvas: Canvas,
  width: Int,
  height: Int,
  style: TableAppearance,
  paint: Paint,
) {
  val half = style.borderWidth * 0.5f
  val radius = style.radius.toFloat().coerceAtMost(minOf(width, height) * 0.5f)
  val diameter = 2 * radius
  val right = width.toFloat()
  val bottom = height.toFloat()
  paint.color = style.border
  paint.strokeWidth = style.borderWidth.toFloat()
  paint.style = Paint.Style.STROKE
  paint.isAntiAlias = true
  canvas.drawLine(radius, half, right - radius, half, paint)
  canvas.drawLine(radius, bottom - half, right - radius, bottom - half, paint)
  canvas.drawLine(half, radius, half, bottom - radius, paint)
  canvas.drawLine(right - half, radius, right - half, bottom - radius, paint)
  if (radius > half) {
    canvas.drawArc(half, half, diameter - half, diameter - half, 180f, 90f, false, paint)
    canvas.drawArc(
      right - diameter + half,
      half,
      right - half,
      diameter - half,
      270f,
      90f,
      false,
      paint,
    )
    canvas.drawArc(
      right - diameter + half,
      bottom - diameter + half,
      right - half,
      bottom - half,
      0f,
      90f,
      false,
      paint,
    )
    canvas.drawArc(
      half,
      bottom - diameter + half,
      diameter - half,
      bottom - half,
      90f,
      90f,
      false,
      paint,
    )
  }
  paint.style = Paint.Style.FILL
  paint.isAntiAlias = false
}
