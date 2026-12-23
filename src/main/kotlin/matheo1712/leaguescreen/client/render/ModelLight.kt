package matheo1712.leaguescreen.client.render

import com.mojang.blaze3d.systems.RenderSystem
import org.joml.Vector3f

/**
 * L'éclairage des modèles 3D (dresseurs et Pokémon) dans la texture d'un mur.
 *
 * Le jeu ombre les modèles d'entités selon deux directions de lumière, qui restent celles du
 * dernier rendu (monde ou interface) : un modèle vu de face y perdait d'un quart à la moitié de sa
 * lumière. Ici, elles viennent de devant, en haut à gauche et en haut à droite : ce qu'on voit du
 * modèle garde les couleurs de sa texture, comme dans l'éditeur.
 */
object ModelLight {

    /** Dans le repère du mur : x vers la droite, y vers le haut, z vers le spectateur. */
    val LEFT: Vector3f = Vector3f(-0.6f, 0.6f, 0.53f).normalize()
    val RIGHT: Vector3f = Vector3f(0.6f, 0.6f, 0.53f).normalize()

    /**
     * À appeler avant de dessiner le tableau. Rien à remettre ensuite : le jeu règle ses propres
     * directions avant de dessiner le monde, puis avant l'interface.
     */
    fun apply() = RenderSystem.setShaderLights(LEFT, RIGHT)
}
