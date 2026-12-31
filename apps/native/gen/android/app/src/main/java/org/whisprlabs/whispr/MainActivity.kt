package org.whisprlabs.whispr

import android.graphics.Color
import android.os.Bundle
import android.view.View
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // shortcut: the bars stay dark in the light theme. Tell the app which one is on to change that.
    val dark = SystemBarStyle.dark(Color.TRANSPARENT)
    enableEdgeToEdge(dark, dark)
    super.onCreate(savedInstanceState)
    // Android no longer makes room for the bars and the keyboard by itself.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, all ->
      val types = WindowInsetsCompat.Type.systemBars() or
        WindowInsetsCompat.Type.displayCutout() or
        WindowInsetsCompat.Type.ime()
      val edges = all.getInsets(types)
      view.setPadding(edges.left, edges.top, edges.right, edges.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
}
