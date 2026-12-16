/**
 * Host half of the math-format plugin.
 *
 * The DSH Web Markdown renderer already typesets TeX delimiters and `math`
 * fences with KaTeX, but a plain code fence or Unicode pseudo-math stays
 * literal. This plugin contributes one profile-wide system-prompt section so
 * the model emits TeX delimiters for every formula instead.
 *
 * @module @local/dsh-math-format
 */

/** Loader plugin name. */
export const name = 'math-format'

/** The prompt service must exist before this plugin can contribute. */
export const inject = ['systemPrompt']

/**
 * Keep the model's Markdown inside the grammar the Web renderer understands.
 *
 * `String.raw` preserves TeX backslashes such as `\sum` and `\|` in the
 * template literal.
 */
const PROMPT = String.raw`## Math formatting

Typeset every mathematical formula in TeX with Markdown math delimiters, not as plain text or pseudo-math:
- Inline formulas: $...$ (for example $x_i$, $\theta_j$, $q_L$).
- Display formulas: $$...$$ on their own lines, or a fenced code block whose language is math.
- Use TeX for all subscripts, superscripts, fractions, roots, sums, products, norms, Greek letters, and multi-line aligned equations, for example $\frac{a}{b}$, $\sqrt{x}$, $\sum_{j}$, $\|g(q)\|^2$, and \begin{aligned} ... \end{aligned} inside display math.
- Do not put formulas in an unlabeled code fence, in inline code, or as Unicode or ASCII notation such as x_i, x^2, x², or Σ_j. Code fences are for executable or verbatim code, not for mathematical typesetting.
- Keep surrounding prose outside the math delimiters.`

/**
 * Register the math-format prompt section.
 * @param ctx - owning plugin context.
 */
export function apply(ctx) {
  ctx.systemPrompt.section({
    name: 'output:math-format',
    // Before file-reference guidance and tool sections, after policy sections.
    order: 850,
    text: PROMPT,
    interpolate: false,
  })
}
