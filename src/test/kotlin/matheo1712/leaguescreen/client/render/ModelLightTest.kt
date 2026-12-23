package matheo1712.leaguescreen.client.render

import org.joml.Vector3f
import kotlin.math.max
import kotlin.math.min
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class ModelLightTest {

    /** Le calcul du jeu (`minecraft_mix_light`, dans light.glsl). */
    private fun brightness(normal: Vector3f): Float =
        min(1f, (max(0f, ModelLight.LEFT.dot(normal)) + max(0f, ModelLight.RIGHT.dot(normal))) * 0.6f + 0.4f)

    @Test
    fun `la face d'un modele garde toute sa lumiere`() {
        assertEquals(1f, brightness(Vector3f(0f, 0f, 1f)))
    }

    @Test
    fun `les cotes sont ombres, autant a gauche qu'a droite`() {
        val left = brightness(Vector3f(-1f, 0f, 0f))
        assertEquals(left, brightness(Vector3f(1f, 0f, 0f)), 0.001f)
        assertTrue(left in 0.7f..0.9f, "$left")
    }
}
