/**
 * The pages of the site: one for each language of the app (src/shared/languages.ts), in the order its language menu
 * lists them. tr.mjs is the original; every other file has exactly its shape (tests/site/text.test.ts).
 */
import de from './de.mjs'
import en from './en.mjs'
import es from './es.mjs'
import id from './id.mjs'
import it from './it.mjs'
import ptBR from './pt-BR.mjs'
import ru from './ru.mjs'
import tr from './tr.mjs'

export const TEXTS = [id, de, en, es, it, ptBR, tr, ru]

export { de, en, es, id, it, ptBR, ru, tr }
