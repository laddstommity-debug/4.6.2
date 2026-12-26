package uk.pocketpuck.frostpine.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val PondDeep = Color(0xFF102B37)
val PondSurface = Color(0xFF163847)
val IceTeal = Color(0xFF52EAD3)
val TrophyGold = Color(0xFFFFD453)
val FrostWhite = Color(0xFFF2FAFC)

private val SlapshotColorScheme = darkColorScheme(
    primary = IceTeal,
    onPrimary = PondDeep,
    secondary = TrophyGold,
    onSecondary = PondDeep,
    background = PondDeep,
    onBackground = FrostWhite,
    surface = PondSurface,
    onSurface = FrostWhite
)

@Composable
fun SlapshotPinesTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = SlapshotColorScheme,
        content = content
    )
}
