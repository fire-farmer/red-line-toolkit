import { describe, expect, test } from 'claude-code/testing'

import { WRITE_TOOLS, familyOf, isDecorrelated, isSeatType, readOnlyBashProblem, seatModelFor } from './seat'

test('a seat keeps the tools it reports and reads with, and loses the ones that write', () => {
  // SubagentHandback is how a seat delivers its report: refusing it silenced every seat
  for (const tool of ['SubagentHandback', 'Read', 'Grep', 'Glob', 'Bash']) expect(WRITE_TOOLS.has(tool)).toBe(false)
  for (const tool of ['Edit', 'MultiEdit', 'NotebookEdit', 'Write']) expect(WRITE_TOOLS.has(tool)).toBe(true)
})

test('the seat is found bare or namespaced by its plugin, and nothing else is', () => {
  expect(isSeatType('fable-seat')).toBe(true)
  expect(isSeatType('red-line-toolkit:fable-seat')).toBe(true)
  for (const other of ['general-purpose', 'red-line-toolkit:the-adjudicator', 'not-a-fable-seat', 'fable-seat-x', undefined]) {
    expect(isSeatType(other)).toBe(false)
  }
})

describe('model family', () => {
  test('reads the family from an id or an alias', () => {
    expect(familyOf('claude-opus-5-5')).toBe('opus')
    expect(familyOf('claude-fable-5-1')).toBe('fable')
    expect(familyOf('haiku')).toBe('haiku')
    expect(familyOf('gpt-x')).toBe('unknown')
    expect(familyOf(undefined)).toBe('unknown')
  })

  test('the seat takes the family the orchestrator is not', () => {
    expect(seatModelFor('claude-opus-5-5')).toBe('fable')
    expect(seatModelFor('claude-sonnet-5-5')).toBe('fable')
    expect(seatModelFor('claude-fable-5-1')).toBe('opus')
  })

  test('a seat on the author family, or an unknown one, is not decorrelated', () => {
    expect(isDecorrelated('claude-fable-5-1', 'claude-opus-5-5')).toBe(true)
    expect(isDecorrelated('claude-opus-5-5', 'claude-fable-5-1')).toBe(true)
    expect(isDecorrelated('claude-opus-5-5', 'claude-opus-5')).toBe(false)
    expect(isDecorrelated(undefined, 'claude-opus-5-5')).toBe(false)
  })
})

describe('read-only Bash', () => {
  test('lets the commands a seat audits with through', () => {
    for (const command of [
      'git diff HEAD',
      'git diff --staged --stat',
      'git -C /repo log --oneline -5',
      'grep -rn "=>" src/styles | head -20',
      "rg 'color-mix' src/styles",
      'sed -n 1,40p src/app.tsx',
      'find src -name "*.css"',
      'git show HEAD:src/a.ts 2>/dev/null || cat src/a.ts',
      'wc -l src/a.ts 2>&1',
      'LC_ALL=C sort src/list.txt',
      'git ls-tree -r HEAD --name-only tests',
      'node --test tests/decision-gates.test.mjs',
      'npm test',
      'npm test -- --test-reporter=dot 2>&1 | tail -20',
      'node --test --test-name-pattern="panel" tests/review-panel.test.mjs',
      'git --no-pager diff HEAD',
      'git -C /repo --no-pager log -p --no-ext-diff --no-textconv',
      "sed -n '10,20p' src/a.ts",
      'sed -n 5p src/a.ts',
      'grep -n "a > b; c | d" src/a.ts',
      "rg -n --glob '*.ts' 'x' src",
      'TZ=UTC git log -1',
      'sort -u src/list.txt',
      'file src/a.ts',
      // Reads the guard once refused: wider sed scripts, harmless git flags and variables, flag text as a search value
      "sed -n '/^## Rules/,/^## /p' doc.md",
      "git log | sed 's/x/y/'",
      "sed -n '1,5p;9p' f",
      'sed -n -e 5p f',
      "sed -n '5,+3p' f",
      'sed 5q f',
      'git --no-optional-locks status',
      'git --version',
      'git diff --text',
      'git log @{u}..HEAD --oneline',
      'GIT_PAGER=cat git log',
      'CI=1 npm test',
      'git log &>/dev/null -p',
      'claude plugin test mods/fable-seat-guard',
      '# check the tree first\ngit status',
      'git diff HEAD \\\n  --stat',
      'grep -n "it\'s" f',
      'grep -n "TODO$" f',
      'grep -E "^(a|b)$" f',
      'rg "^$" f',
      'npm test; echo "exit $?"',
      'node --test t.mjs; echo $?',
      "sed -nE 's/^v: (.*)/\\1/p' f",
      'sed -ne 5p f',
      "sed -n '/hooks\\/seat/p' f",
      'git show HEAD@{1}',
      'sort < list.txt',
      'cat <<<x',
      'ls src/*.ts ./*.md',
      'ls a*.txt',
      'ls a?.txt a[bc].txt',
      // A `$` before the end, a space, a tab or a newline is a literal regex anchor
      'rg x f foo$',
      'rg foo$ f',
      'rg foo$\tf',
      'rg foo$\nls',
      'git -C src log',
      'find src -name "*.css"',
    ]) {
      expect(readOnlyBashProblem(command)).toBeUndefined()
    }
  })

  test('refuses anything that writes or runs something else', () => {
    const refused: Array<[string, string]> = [
      ['echo x > src/a.ts', 'output redirection'],
      ['cat a >> b', 'output redirection'],
      ['sed -i s/a/b/ src/a.ts', 'sed -i s/a/b/ src/a.ts'],
      ['sed --in-place s/a/b/ f', 'sed --in-place s/a/b/ f'],
      ['find . -name x -delete', 'find . -name x -delete'],
      ['find . -execdir rm {} +', 'find . -execdir rm {} +'],
      ['sort -o out.txt in.txt', 'sort -o out.txt in.txt'],
      ['git checkout -- src/a.ts', 'git checkout'],
      ['git diff --output=patch.diff', 'git --output'],
      ['rg -iz x', 'rg -iz'],
      ['git', 'git'],
      ['rm -rf src', 'rm'],
      ['grep x a | tee b', 'tee'],
      ['npm run build', 'npm'],
      ['npm install', 'npm'],
      ['npm run test', 'npm'],
      ['node -e "require(1)"', 'node'],
      ['node scripts/ledger.mjs audit', 'node'],
      ['node --test x > out.txt', 'output redirection'],
      ['node --test --import ./x.mjs t.mjs', 'node'],
      ['node --test -e 1', 'node'],
      ['node --test --test-reporter=./r.mjs t.mjs', 'node'],
      ['node --test --test-reporter-destination=out.txt t.mjs', 'node'],
      ['npm test --script-shell=bash', 'npm'],
      ['npm test -- --require x', 'npm'],
      ['cat $(ls)', 'command or process substitution'],
      ['diff <(git show HEAD:a) a', 'command or process substitution'],
      ['ls && touch done', 'touch'],
      ['constructor x', 'constructor'],
      ['toString', 'toString'],
      // Git config and the helpers it runs: a pager, an external diff, a textconv driver
      ["git -c core.pager='sh -c x' log", 'git -c'],
      ['git -C /repo -c diff.external=x diff', 'git -c'],
      ['git --exec-path=/tmp log', 'git --exec-path'],
      ['git diff --ext-diff', 'git --ext-diff'],
      ['git log -p --textconv', 'git --textconv'],
      ['git grep -O x', 'git -O'],
      ['git grep --open-files-in-pager=vim x', 'git --open-files-in-pager'],
      ['git show --output patch.diff', 'git --output'],
      // An environment variable that names a program
      ['GIT_EXTERNAL_DIFF=x git diff', 'environment variable GIT_EXTERNAL_DIFF'],
      ['PAGER=x git log', 'environment variable PAGER'],
      ['LC_ALL=C GIT_PAGER=x git log', 'environment variable GIT_PAGER'],
      // rg options that run a program
      ['rg --pre ./x pattern', 'rg --pre'],
      ['rg --pre=./x pattern', 'rg --pre'],
      ['rg --pre-glob "*.pdf" x', 'rg --pre-glob'],
      ['rg -z x', 'rg -z'],
      ['rg --search-zip x', 'rg --search-zip'],
      ['rg --hostname-bin=./x x', 'rg --hostname-bin'],
      // A flag hidden in quotes is still a flag
      ['rg "--pre" ./x pattern', 'rg --pre'],
      ['git "-c" core.pager=x log', 'git -c'],
      // sed scripts that write or run: only print, delete, quit, line-number and substitute commands pass
      ["sed -n '1w out.txt' src/a.ts", 'sed -n 1w out.txt src/a.ts'],
      ["sed -n '1e touch x' src/a.ts", 'sed -n 1e touch x src/a.ts'],
      ["sed 's/a/b/w out.txt' src/a.ts", 'sed s/a/b/w out.txt src/a.ts'],
      ['sed -n 1,5p -i src/a.ts', 'sed -n 1,5p -i src/a.ts'],
      // Other read commands' options that run a program or write a file
      ['sort --compress-program=./x big.txt', 'sort --compress-program=./x big.txt'],
      ['file -C -m magic', 'file -C -m magic'],
      // A background `&` starts a second command, which is checked too
      ['ls & touch x', 'touch'],
      // One scanner reads words and operators alike, so a quote can't hide an operator from it
      ["git diff HEAD   # what's changed\nrm -rf build", 'rm'],
      ['ls "$(touch x)"', 'command or process substitution'],
      ['ls "`touch x`"', 'command or process substitution'],
      ['echo "it\'s" > out.txt; echo "it\'s"', 'output redirection'],
      ["echo \\' > out.txt \\'", 'output redirection'],
      ['git diff HEAD --output\\\n patch.diff', 'git --output'],
      ['cat =(touch x)', 'command or process substitution'],
      ["rg --$'pre' ./x p", 'shell expansion'],
      ['rg --{pre,x} p', 'shell expansion'],
      ['ls "$HOME"', 'shell expansion'],
      ["ls it's", 'unterminated quote'],
      ["'' x", 'empty command'],
      ['(cd src; touch x)', 'command or process substitution'],
      ['cat a >>/dev/null', 'output redirection'],
      // grep may be ugrep, which runs filters and writes or loads configs
      ["grep -r --filter='*:touch x' TODO .", 'grep --filter'],
      ['grep --save-config TODO src', 'grep --save-config'],
      ['grep ---cfg TODO src', 'grep ---cfg'],
      // find may be bfs, where -rm deletes
      ['find build -rm', 'find build -rm'],
      // getopt_long takes abbreviations, and a short option can sit anywhere in a cluster
      ['sort --out=sorted.txt list.txt', 'sort --out=sorted.txt list.txt'],
      ['sort --compress-prog=./x big.txt', 'sort --compress-prog=./x big.txt'],
      ['git grep --open x', 'git --open'],
      ['git grep -nO x', 'git -nO'],
      ['git cat-file --textc HEAD:f', 'git --textc'],
      ['git cat-file --filters HEAD:f', 'git --filters'],
      ['file --comp x', 'file --comp x'],
      ['PAGER=less git log', 'environment variable PAGER'],
      // Every argument is checked: which options take a value, and whether `--` ends the options, differs by tool
      ["rg -n -e '--pre' mods", 'rg --pre'],
      ["git grep -n -e '--output' mods", 'git --output'],
      ["git log -S '--ext-diff'", 'git --ext-diff'],
      ['rg -tzsh x', 'rg -tzsh'],
      ['git diff -C --output=patch.diff', 'git --output'],
      ['git show -m --output=x', 'git --output'],
      ['git log -p -m --ext-diff', 'git --ext-diff'],
      ['git log --pretty --output=x', 'git --output'],
      ['git grep -GO pat', 'git -GO'],
      ['git grep -LO pat', 'git -LO'],
      ["grep --color --filter='*:touch x' TODO .", 'grep --filter'],
      ['sort --temp -- -o out.txt in.txt', 'sort --temp -- -o out.txt in.txt'],
      ['rg --ignore-file -- --pre=./x pat .', 'rg --pre'],
      ["grep -r -N -- --filter='*:touch x' .", 'grep --filter'],
      ['file --separator -- -C -m magic', 'file --separator -- -C -m magic'],
      ['git diff --no-index --src-prefix -- --output=x a b', 'git --output'],
      ['rg -e "5">/dev/null --pre ./x pat', 'rg --pre'],
      // Braces: only a word-free `{…}` such as `@{u}` is literal
      ['rg {{},--pre=./x} .', 'shell expansion'],
      ['rg {\\},--pre=./x} .', 'shell expansion'],
      ["rg {'}',--pre=./x} .", 'shell expansion'],
      ['wc -l src/{a,b}.ts', 'shell expansion'],
      ['ls src/{1..3}', 'shell expansion'],
      // Heredocs aren't modelled, and a redirect's target is never a command word
      ["cat <<EOF\necho '\nEOF\ntouch x\n#'", 'heredoc'],
      ['<<<cat rm -rf build', 'rm'],
      ['<cat rm -rf build', 'rm'],
      ['cat < ; touch x', 'touch'],
      // `>&N` ends at the number
      ['git diff HEAD >&1.patch', 'output redirection'],
      ['ls >&1#; touch x', 'output redirection'],
      // An escaped or bracketed `/` is where sed sees it
      ["sed 's/a\\/b/;/w ./p' f", 'sed s/a\\/b/;/w ./p f'],
      ["sed -n '/x\\/p;/w ./p' f", 'sed -n /x\\/p;/w ./p f'],
      ["sed 's/[/]/;/w ./p' f", 'sed s/[/]/;/w ./p f'],
      // Whitespace the shell reads as a word character
      ['rg pat\u00a0-e --pre=./x .', 'unusual whitespace'],
      ['ls $HOME', 'shell expansion'],
      ['grep "$USER" f', 'shell expansion'],
      // A glob with nothing or a dash before it can expand into a flag; after any other text it can't
      ['rg pat *', 'shell expansion'],
      ['ls -l ?pre', 'shell expansion'],
      ['rg pat [-]-pre=x', 'shell expansion'],
      ["rg pat ''*", 'shell expansion'],
      ['rg pat ""*', 'shell expansion'],
      ['rg pat -*', 'shell expansion'],
      ["rg pat '-'*", 'shell expansion'],
      ['rg pat --p*', 'shell expansion'],
      ['rg pat --pr[e]=x', 'shell expansion'],
      ['rg pat \\-* .', 'shell expansion'],
      // A glob as git -C's value can expand to two words and make the second the subcommand
      ['git -C c* log -fd', 'shell expansion'],
      // zsh expansions that a `$` starts besides a name: $=, $~ and $^ split, glob or spread a variable; $[…] is arithmetic
      ['rg pat $=TERM .', 'shell expansion'],
      ['rg pat "$~TERM" .', 'shell expansion'],
      ['rg pat $^TERM .', 'shell expansion'],
      ['head $[0-1] f', 'shell expansion'],
    ]
    for (const [command, problem] of refused) {
      expect(readOnlyBashProblem(command)).toBe(problem)
    }
  })
})
