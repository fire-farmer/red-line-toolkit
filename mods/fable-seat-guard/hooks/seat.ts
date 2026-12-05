// The agent type the pipelines dispatch a decorrelated audit seat as: the toolkit's agents/fable-seat.md.
// A plugin's agents are namespaced, so the toolkit dispatches it as `red-line-toolkit:fable-seat`.
export const SEAT_TYPE = 'fable-seat'

/** Whether a dispatch's subagent type is the seat: bare, or namespaced by the plugin that ships it. */
export function isSeatType(subagentType: string | undefined): boolean {
  return subagentType === SEAT_TYPE || (subagentType ?? '').endsWith(`:${SEAT_TYPE}`)
}

// The tools that change files, which a seat never calls. Its agent file, the toolkit's agents/fable-seat.md, decides which tools a
// seat has; this is not an allow-list, because the harness adds tools of its own (SubagentHandback
// delivers the seat's report) that no list here can name.
export const WRITE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'MultiEdit', 'NotebookEdit', 'Write'])

const FAMILIES = ['fable', 'opus', 'sonnet', 'haiku'] as const
export type Family = (typeof FAMILIES)[number] | 'unknown'

/** The family a model id or alias belongs to: `claude-opus-5-5` → `opus`. */
export function familyOf(model: string | undefined): Family {
  const id = (model ?? '').toLowerCase()
  return FAMILIES.find(family => id.includes(family)) ?? 'unknown'
}

/** The seat's model: Fable, or Opus when the orchestrator is itself Fable. */
export function seatModelFor(parentModel: string): 'fable' | 'opus' {
  return familyOf(parentModel) === 'fable' ? 'opus' : 'fable'
}

/** Decorrelated: the seat ran on a known family that isn't the orchestrator's. */
export function isDecorrelated(seatModel: string | undefined, parentModel: string): boolean {
  const seat = familyOf(seatModel)
  return seat !== 'unknown' && seat !== familyOf(parentModel)
}

// Commands a seat may run, and for some, the arguments that would make them write or run another program.
// A guard against a seat changing the tree by accident, not a sandbox.
const READ_ONLY: Record<string, ((args: string[]) => boolean) | null> = {
  cat: null,
  cd: null,
  cut: null,
  diff: null,
  echo: null,
  head: null,
  jq: null,
  ls: null,
  nl: null,
  pwd: null,
  stat: null,
  tail: null,
  tr: null,
  wc: null,
  basename: null,
  dirname: null,
  realpath: null,
  // file -C compiles a magic file, which writes one
  file: args => dangerousOption(args, { long: ['compile'], short: 'C' }) !== undefined,
  // sed's script language writes (w) and runs commands (e), so only scripts that print, delete, quit or substitute pass
  sed: args => !isSedRead(args),
  sort: args => dangerousOption(args, { long: ['output', 'compress-program'], short: 'o' }) !== undefined,
  // find here may be bfs, where -rm is -delete
  find: args => args.some(a => /^-(delete|rm|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/.test(a)),
}

const READ_ONLY_GIT = new Set([
  'blame',
  'cat-file',
  'describe',
  'diff',
  'grep',
  'log',
  'ls-files',
  'ls-tree',
  'merge-base',
  'rev-parse',
  'shortlog',
  'show',
  'status',
])

// Git options before the subcommand a seat may pass. -c sets config, and config names programs git runs (a pager,
// an external diff, a textconv driver), so it never passes.
const GIT_GLOBAL_FLAGS = new Set(['--no-pager', '-P', '--no-optional-locks'])

/**
 * The options that write a file or run a program, for a command whose others only read. Every argument is checked,
 * option values and arguments after `--` included: which options take a value, and whether `--` ends the options,
 * differs by tool and subcommand, so skipping either would let a dangerous flag pass as a value. The cost is that a
 * search for a dangerous flag's own text (`rg -e '--pre'`) is refused; search for it without its dashes. Long options
 * match by any prefix, since getopt_long takes abbreviations (`sort --out=f`), unless the prefix is an option of its
 * own (`safeLong`). `short` letters are refused anywhere in a cluster.
 */
type OptionRules = { long: string[]; short?: string; safeLong?: string[] }

const GIT_RUNS: OptionRules = { long: ['output', 'ext-diff', 'textconv', 'filters', 'open-files-in-pager'], short: 'O', safeLong: ['text'] }
// rg options that run a program: a preprocessor, a decompressor, a hostname command.
const RG_RUNS: OptionRules = { long: ['pre', 'pre-glob', 'search-zip', 'hostname-bin'], short: 'z' }
// grep options that run a program or write or load a config: ugrep, which may stand in for grep, has all of these.
const GREP_RUNS: OptionRules = { long: ['filter', 'save-config', 'config', 'pager', 'view'], short: 'Q' }

// Environment variables a seat may set in front of a command: locale, time zone, colour and the test-run flags. Others
// can name a program for the command to run (GIT_PAGER, GIT_EXTERNAL_DIFF, PAGER, EDITOR); a pager set to `cat` passes.
const SAFE_ENV = /^(LC_[A-Z]+|LANG|LANGUAGE|TZ|NO_COLOR|FORCE_COLOR|COLUMNS|TERM|CI|NODE_ENV)$/
const SAFE_ENV_VALUE = /^(GIT_PAGER|PAGER)=cat$/

/** Why `command` could change something, or undefined when it only reads. */
export function readOnlyBashProblem(command: string): string | undefined {
  const parsed = parseCommands(command)
  if (typeof parsed === 'string') return parsed

  for (const words of parsed) {
    let i = 0
    for (; /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] ?? ''); i += 1) {
      const assignment = words[i] ?? ''
      const name = assignment.split('=')[0] ?? ''
      if (!SAFE_ENV.test(name) && !SAFE_ENV_VALUE.test(assignment)) return `environment variable ${name}`
    }
    const name = words[i]
    if (name === undefined) continue
    if (name === '') return 'empty command'
    const rest = words.slice(i + 1)

    if (name === 'git') {
      const problem = gitProblem(rest)
      if (problem !== undefined) return problem
      continue
    }
    if (name === 'rg' || name === 'grep') {
      const flag = dangerousOption(rest, name === 'rg' ? RG_RUNS : GREP_RUNS)
      if (flag !== undefined) return `${name} ${flagName(flag)}`
      continue
    }

    // Running the tests lets a seat confirm a check is red or green; node, npm and claude run nothing else.
    // Only paths and a few `--test-*` options pass: a flag like --import, -e or --script-shell runs other code.
    if (name === 'node' && rest[0] === '--test' && rest.slice(1).every(isTestArg)) continue
    if (name === 'npm' && rest[0] === 'test' && (rest.length === 1 || (rest[1] === '--' && rest.slice(2).every(isTestArg)))) continue
    if (name === 'claude' && rest[0] === 'plugin' && rest[1] === 'test' && rest.slice(2).every(a => !a.startsWith('-'))) continue

    // An own key only: `name in` would let `constructor` or `toString` through as commands
    const writes = Object.hasOwn(READ_ONLY, name) ? READ_ONLY[name] : undefined
    if (writes === undefined) return name
    if (writes !== null && writes(rest)) return [name, ...rest].join(' ')
  }

  return undefined
}

// A test runner's argument a seat may pass: a path, or an option that only filters or formats the run. A custom
// reporter is a module path, and a reporter destination writes a file, so neither passes.
const TEST_OPTION = /^--test-(?:name-pattern|skip-pattern|only|concurrency|timeout)(?:=|$)|^--test-reporter=(?:spec|tap|dot)$/
const isTestArg = (arg: string): boolean => !arg.startsWith('-') || TEST_OPTION.test(arg)

/** A long flag without its value (`--pre=./x` → `--pre`); a short-flag cluster such as `-iz` stays whole. */
const flagName = (arg: string): string => (arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : arg)

/** The first argument that is one of `rules`' options, or undefined. */
function dangerousOption(args: string[], rules: OptionRules): string | undefined {
  return args.find(arg => {
    // ugrep reads `---<file>` as a config file to load
    if (arg.startsWith('---')) return true
    if (arg.startsWith('--')) {
      const name = arg.slice(2).split('=')[0] ?? ''
      return name !== '' && !rules.safeLong?.includes(name) && rules.long.some(option => option.startsWith(name))
    }
    return /^-[^-]/.test(arg) && [...arg.slice(1)].some(letter => rules.short?.includes(letter))
  })
}

// A sed script that only reads: commands that print, delete, quit, print the line number or substitute, each with an
// optional address or range. No w, W, r, R or e command, no w or e substitution flag, no braces. A body reads escapes
// and bracket expressions as sed does, so an escaped or bracketed `/` can't move where the guard sees a delimiter.
const SED_BODY = String.raw`(?:[^/\\\n\[]|\\.|\[\^?\]?[^\]\n]*\])*`
const SED_ADDRESS = String.raw`(?:\d+|\$|/${SED_BODY}/I?)`
const SED_COMMAND = String.raw`(?:${SED_ADDRESS}(?:,(?:${SED_ADDRESS}|[+~]\d+))?)?\s*!?\s*(?:[pdqQ=]\d*|s/${SED_BODY}/${SED_BODY}/[gpI\d]*)`
const SED_SCRIPT = new RegExp(String.raw`^\s*${SED_COMMAND}(?:\s*;\s*${SED_COMMAND})*\s*;?\s*$`)

/** `sed [-nEr…] <script>|-e <script>… [files]` with only reading scripts and no other option. */
function isSedRead(args: string[]): boolean {
  let script = false
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? ''
    if (/^-[nEr]+$/.test(arg) || ['--quiet', '--silent'].includes(arg)) continue
    if (/^-[nEr]*e$/.test(arg)) {
      i += 1
      if (!SED_SCRIPT.test(args[i] ?? '')) return false
      script = true
    } else if (arg.startsWith('-')) {
      return false
    } else if (!script) {
      if (!SED_SCRIPT.test(arg)) return false
      script = true
    }
  }
  return script
}

/** Why `git <args>` could write or run another program, or undefined when it only reads. */
function gitProblem(args: string[]): string | undefined {
  if (args.length === 1 && args[0] === '--version') return undefined
  let i = 0
  for (; i < args.length && (args[i] ?? '').startsWith('-'); i += 1) {
    const arg = args[i] ?? ''
    if (arg === '-C') {
      i += 1
      // A glob here can expand to several words and move a write subcommand into the slot read below (`-C c* log`)
      if (/[*?[]/.test(args[i] ?? '')) return 'shell expansion'
    } else if (!GIT_GLOBAL_FLAGS.has(arg)) return `git ${flagName(arg)}`
  }
  const sub = args[i]
  if (sub === undefined || !READ_ONLY_GIT.has(sub)) return `git ${sub ?? ''}`.trim()
  const flag = dangerousOption(args.slice(i + 1), GIT_RUNS)
  return flag === undefined ? undefined : `git ${flagName(flag)}`
}

// A `$` is literal only before the end, a space, tab or newline, a closing `"` or `?` (`"TODO$"`, `foo$`, and `$?`, the
// exit status a seat reads to confirm red or green). Before anything else it may start an expansion, zsh's `$=NAME`,
// `$~NAME`, `$^NAME` and `$[…]` among them, so it fails closed.
const expandsAfterDollar = (next: string | undefined): boolean => next !== undefined && !/[ \t\n"?]/.test(next)

/**
 * Each command's words in `command`, read left to right as the shell would: quotes and escapes removed, split at
 * `&&`, `||`, `;`, `|`, `|&`, `&` and newlines, comments dropped. It takes these redirects: `[N]>&M`, `[N]>/dev/null`,
 * `&>/dev/null`, and `<` or `<<<` with their target, which is never a command word. Anything it doesn't model fails
 * closed, as the reason it refuses: an expansion (`$NAME`, `$'…'`, a brace list, a glob that could expand into a flag), a substitution or subshell, a
 * heredoc, another redirect, whitespace other than space, tab and newline, or an unterminated quote.
 */
function parseCommands(text: string): string[][] | string {
  const commands: string[][] = [[]]
  let word: string | undefined
  // Whether the word holds a quoted part: a quoted digit before `>` is a word, not a file descriptor
  let quoted = false
  // Set by `<` and `<<<`: the next word is the redirect's target
  let target = false
  const push = (): void => {
    if (word !== undefined && !target) commands[commands.length - 1]?.push(word)
    if (word !== undefined) target = false
    word = undefined
    quoted = false
  }
  const split = (): void => {
    push()
    // A `<` with no target before the next command can't make that command's name its target
    target = false
    commands.push([])
  }

  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? ''
    const next = text[i + 1]
    if (c === '\\') {
      // A backslash-newline joins two lines; any other backslash makes the next character literal
      if (next !== '\n') word = (word ?? '') + (next ?? '')
      i += 1
    } else if (c === "'") {
      const close = text.indexOf("'", i + 1)
      if (close < 0) return 'unterminated quote'
      word = (word ?? '') + text.slice(i + 1, close)
      quoted = true
      i = close
    } else if (c === '"') {
      let value = ''
      let j = i + 1
      for (; j < text.length && text[j] !== '"'; j += 1) {
        const d = text[j] ?? ''
        if (d === '`' || (d === '$' && text[j + 1] === '(')) return 'command or process substitution'
        if (d === '$' && expandsAfterDollar(text[j + 1])) return 'shell expansion'
        if (d === '\\' && '"\\$`\n'.includes(text[j + 1] ?? 'x')) {
          j += 1
          if (text[j] !== '\n') value += text[j] ?? ''
        } else {
          value += d
        }
      }
      if (j >= text.length) return 'unterminated quote'
      word = (word ?? '') + value
      quoted = true
      i = j
    } else if (c === '#' && word === undefined) {
      const end = text.indexOf('\n', i)
      i = (end < 0 ? text.length : end) - 1
    } else if (c === '`' || c === '(' || c === ')' || (c === '$' && next === '(')) {
      return 'command or process substitution'
    } else if (c === '$' && /['"]/.test(next ?? '')) {
      return 'shell expansion'
    } else if (c === '$' && expandsAfterDollar(next)) {
      return 'shell expansion'
    } else if (c === '{' && !/^[^{},'"\\\s]*\}/.test(text.slice(i + 1))) {
      // `{}`, `@{u}` and `HEAD@{1}` are literal; a list, a range or anything nested may expand into flags
      return 'shell expansion'
    } else if (c === '{' && /\.\./.test(text.slice(i + 1, text.indexOf('}', i)))) {
      return 'shell expansion'
    } else if (c === '>' || (c === '&' && next === '>')) {
      // A file descriptor written against the `>` (2>&1) belongs to the redirect, not to the command's words
      if (c === '>' && word !== undefined && !quoted && /^\d+$/.test(word)) word = undefined
      else push()
      const from = c === '>' ? i + 1 : i + 2
      const rest = text.slice(from)
      const redirect = (c === '>' ? /^&\d+(?=[ \t\n;&|<>]|$)/.exec(rest) : null) ?? /^[ \t]*\/dev\/null(?=[ \t\n;&|<>]|$)/.exec(rest)
      if (redirect === null) return 'output redirection'
      i = from + redirect[0].length - 1
    } else if (c === '&' || c === '|') {
      split()
      if (next === '&' || (next === '|' && c === '|')) i += 1
    } else if (c === ';' || c === '\n') {
      split()
    } else if (c === '<') {
      if (next === '<' && text[i + 2] !== '<') return 'heredoc'
      push()
      if (next === '<') i += 2
      target = true
    } else if (/[*?[]/.test(c) && (word === undefined || word === '' || word.startsWith('-'))) {
      // A glob expands to names that begin with the text before it. With nothing before it (`*`, `''*`) or a dash
      // (`-*`, `--p*`) it can match a file named like a flag (`--pre=x`); after any other text it can't
      return 'shell expansion'
    } else if (c === ' ' || c === '\t') {
      push()
    } else if (/\s/.test(c)) {
      return 'unusual whitespace'
    } else {
      word = (word ?? '') + c
    }
  }
  push()
  return commands.filter(words => words.length > 0)
}
