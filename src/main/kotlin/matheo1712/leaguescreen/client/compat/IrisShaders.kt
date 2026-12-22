package matheo1712.leaguescreen.client.compat

import net.irisshaders.iris.api.v0.IrisApi

/**
 * Le seul fichier qui parle à Iris : un pack de shaders est-il actif en ce moment ? Chargé par son
 * nom, uniquement si le mod est là.
 */
@Suppress("unused") // appelé par réflexion depuis LeagueScreenClient
object IrisShaders {

    @JvmStatic
    fun active(): Boolean = IrisApi.getInstance().isShaderPackInUse
}
