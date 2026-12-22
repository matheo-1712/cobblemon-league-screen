/**
 * ------------------
 * General rules
 * ------------------
 */
const val C_FOLDER = "leaguescreen/themes"

/** Distance maximale entre le joueur et le centre de la borne, en blocs. */
const val C_REACH = 8.0

/**
 * ------------------
 * Link rules
 * ------------------
 */
const val C_MAX_DISTANCE = 64

/**
 * ------------------
 * Battle tracker rules
 * ------------------
 */
const val C_POLL_INTERVAL = 5

/**
 * ------------------
 * Follow book rules
 * ------------------
 */
/** Dix secondes. */
const val C_VICTORY_TICKS = 200L

/**
 * ------------------
 * Side rules
 * ------------------
 */
// En dessous de cet écart, en blocs, les deux dresseurs sont alignés face au mur : ni gauche ni droite.
const val C_MIN_GAP = 1.0

/**
 * ------------------
 * Screen block entity data keys
 * ------------------
 */
const val C_WALL = "wall"
const val C_BOARD = "board"
const val C_THEME = "theme"

/**
 * ------------------
 * Terminal block entity data keys
 * ------------------
 */
const val C_WALLS = "walls"
const val C_ARENA = "arena"
const val C_LEGACY_WALL = "linked_wall"

/**
 * ------------------
 * Default theme rules
 * ------------------
 */
const val C_COURONNE_ID = "cobblemon-league-screen:couronne"

/** Le thème des nouveaux écrans et bornes, et le premier du menu. */
const val C_DEFAULT_THEME_ID = "cobblemon-league-screen:default_theme"

/**
 * ------------------
 * Shader pack rules
 * ------------------
 */
/**
 * Luminosité du mur (0 à 1) quand un pack de shaders est actif. Le mur est à pleine lumière pour se
 * lire de nuit ; un pack y ajoute le soleil et un halo, et les couleurs claires viraient au blanc.
 */
const val C_SHADER_BRIGHTNESS = 0.6f

/**
 * ------------------
 * Color rules
 * ------------------
 */
const val COLOR_WHITE = 0xFFFFFFFF.toInt()