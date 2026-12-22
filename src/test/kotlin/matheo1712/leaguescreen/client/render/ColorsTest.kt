package matheo1712.leaguescreen.client.render

import kotlin.test.Test
import kotlin.test.assertEquals

class ColorsTest {

    @Test
    fun `un gris garde la part de luminosite demandee et reste opaque`() {
        assertEquals(0xFF999999.toInt(), Colors.gray(0.6f))
        assertEquals(Colors.WHITE, Colors.gray(1f))
        assertEquals(0xFF000000.toInt(), Colors.gray(0f))
    }

    @Test
    fun `une luminosite hors bornes est ramenee entre 0 et 1`() {
        assertEquals(Colors.WHITE, Colors.gray(3f))
        assertEquals(0xFF000000.toInt(), Colors.gray(-1f))
    }
}
