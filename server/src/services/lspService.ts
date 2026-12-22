import * as esbuild from 'esbuild';

export interface LspPosition {
  line: number;
  character: number;
}

export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

export interface LspDiagnostic {
  range: LspRange;
  severity: 1 | 2 | 3 | 4;
  source: string;
  message: string;
}

export interface LspCompletionItem {
  label: string;
  kind: number;
  detail: string;
  insertText?: string;
}

export interface OpenDocument {
  uri: string;
  languageId: string;
  text: string;
  version: number;
}

const TS_KEYWORDS = [
  'const', 'let', 'var', 'function', 'async', 'await', 'return',
  'if', 'else', 'for', 'while', 'switch', 'case', 'break',
  'try', 'catch', 'finally', 'throw', 'import', 'export',
  'interface', 'type', 'class', 'extends', 'implements', 'new',
];

const PYTHON_KEYWORDS = [
  'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while',
  'import', 'from', 'as', 'try', 'except', 'finally', 'raise',
  'with', 'yield', 'lambda', 'pass', 'break', 'continue', 'True', 'False', 'None',
];

const CONSOLE_MEMBERS: LspCompletionItem[] = [
  { label: 'log', kind: 2, detail: '(...data: any[]) => void', insertText: 'log($1)' },
  { label: 'error', kind: 2, detail: '(...data: any[]) => void', insertText: 'error($1)' },
  { label: 'warn', kind: 2, detail: '(...data: any[]) => void', insertText: 'warn($1)' },
  { label: 'info', kind: 2, detail: '(...data: any[]) => void', insertText: 'info($1)' },
  { label: 'table', kind: 2, detail: '(tabularData: any) => void', insertText: 'table($1)' },
  { label: 'time', kind: 2, detail: '(label?: string) => void', insertText: 'time($1)' },
  { label: 'timeEnd', kind: 2, detail: '(label?: string) => void', insertText: 'timeEnd($1)' },
];

const MATH_MEMBERS: LspCompletionItem[] = [
  { label: 'max', kind: 2, detail: '(...values: number[]) => number' },
  { label: 'min', kind: 2, detail: '(...values: number[]) => number' },
  { label: 'floor', kind: 2, detail: '(x: number) => number' },
  { label: 'ceil', kind: 2, detail: '(x: number) => number' },
  { label: 'round', kind: 2, detail: '(x: number) => number' },
  { label: 'random', kind: 2, detail: '() => number' },
  { label: 'sqrt', kind: 2, detail: '(x: number) => number' },
  { label: 'abs', kind: 2, detail: '(x: number) => number' },
  { label: 'PI', kind: 21, detail: 'number (3.14159...)' },
];

const JSON_MEMBERS: LspCompletionItem[] = [
  { label: 'parse', kind: 2, detail: '(text: string) => any' },
  { label: 'stringify', kind: 2, detail: '(value: any, replacer?, space?) => string' },
];

const HOVER_DOCS: Record<string, string> = {
  console: '**console** — Standard output and debugging logger (`log`, `warn`, `error`, `table`).',
  log: '**console.log(...data)** — Prints formatted output to standard out.',
  Math: '**Math** — Built-in mathematical constants and functions.',
  JSON: '**JSON** — Parse and serialize JavaScript Object Notation.',
  reduce: '**Array.prototype.reduce** — Executes a reducer callback on each element of the array.',
  map: '**Array.prototype.map** — Creates a new array populated with the results of calling a function.',
  filter: '**Array.prototype.filter** — Creates a shallow copy filtered down to passing elements.',
  print: '**print(*objects, sep=" ", end="\\n")** — Python built-in standard output function.',
  len: '**len(s)** — Returns the number of items in a Python container.',
};

class LspService {
  private documents = new Map<string, OpenDocument>();

  openDocument(doc: OpenDocument): LspDiagnostic[] {
    this.documents.set(doc.uri, doc);
    return this.analyzeDocument(doc.languageId, doc.text);
  }

  updateDocument(uri: string, text: string, version: number): LspDiagnostic[] {
    const existing = this.documents.get(uri);
    if (!existing) return [];

    existing.text = text;
    existing.version = version;
    return this.analyzeDocument(existing.languageId, text);
  }

  closeDocument(uri: string): void {
    this.documents.delete(uri);
  }

  analyzeDocument(languageId: string, text: string): LspDiagnostic[] {
    if (languageId === 'typescript' || languageId === 'javascript') {
      return this.lintTypeScriptOrJs(languageId, text);
    }
    if (languageId === 'json') {
      return this.lintJson(text);
    }
    if (languageId === 'python') {
      return this.lintPython(text);
    }
    return [];
  }

  private lintTypeScriptOrJs(languageId: string, text: string): LspDiagnostic[] {
    const diagnostics: LspDiagnostic[] = [];
    const loader = languageId === 'typescript' ? 'tsx' : 'jsx';

    try {
      esbuild.transformSync(text, { loader });
    } catch (err: any) {
      const errors = Array.isArray(err?.errors) ? err.errors : [];
      for (const e of errors) {
        const line = Math.max(0, (e.location?.line ?? 1) - 1);
        const col = Math.max(0, e.location?.column ?? 0);
        const len = Math.max(1, e.location?.length ?? 1);
        diagnostics.push({
          range: {
            start: { line, character: col },
            end: { line, character: col + len },
          },
          severity: 1,
          source: 'cloud-ide-lsp',
          message: e.text || 'Syntax error',
        });
      }
    }

    const lines = text.split('\n');
    lines.forEach((lineText, idx) => {
      const debuggerIdx = lineText.indexOf('debugger');
      if (debuggerIdx !== -1 && /^\s*debugger\b/.test(lineText)) {
        diagnostics.push({
          range: {
            start: { line: idx, character: debuggerIdx },
            end: { line: idx, character: debuggerIdx + 8 },
          },
          severity: 2,
          source: 'cloud-ide-lint',
          message: 'Unexpected "debugger" statement',
        });
      }

      const varMatch = lineText.match(/^\s*(var)\s+[a-zA-Z_$]/);
      if (varMatch) {
        const varIdx = lineText.indexOf('var');
        diagnostics.push({
          range: {
            start: { line: idx, character: varIdx },
            end: { line: idx, character: varIdx + 3 },
          },
          severity: 2,
          source: 'cloud-ide-lint',
          message: 'Prefer "const" or "let" instead of "var"',
        });
      }
    });

    return diagnostics;
  }

  private lintJson(text: string): LspDiagnostic[] {
    if (!text.trim()) return [];
    try {
      JSON.parse(text);
      return [];
    } catch (err: any) {
      const msg = String(err?.message || 'Invalid JSON');
      const posMatch = msg.match(/position\s+(\d+)/i);
      const offset = posMatch ? Number(posMatch[1]) : 0;
      const before = text.slice(0, offset);
      const lines = before.split('\n');
      const line = Math.max(0, lines.length - 1);
      const character = lines[lines.length - 1]?.length ?? 0;

      return [
        {
          range: {
            start: { line, character },
            end: { line, character: character + 1 },
          },
          severity: 1,
          source: 'cloud-ide-json',
          message: msg,
        },
      ];
    }
  }

  private lintPython(text: string): LspDiagnostic[] {
    const diagnostics: LspDiagnostic[] = [];
    const lines = text.split('\n');
    const blockPattern = /^\s*(def|class|if|elif|else|for|while|try|except|finally|with)\b.*[^:\s\\]$/;

    lines.forEach((rawLine, idx) => {
      const lineText = rawLine.replace(/#.*$/, '').trimEnd();
      if (!lineText.trim()) return;

      if (rawLine.includes('\t') && rawLine.startsWith(' ')) {
        diagnostics.push({
          range: { start: { line: idx, character: 0 }, end: { line: idx, character: rawLine.length } },
          severity: 1,
          source: 'cloud-ide-python',
          message: 'TabError: inconsistent use of tabs and spaces in indentation',
        });
      }

      if (blockPattern.test(lineText) && !lineText.endsWith(',') && !lineText.endsWith('(')) {
        diagnostics.push({
          range: {
            start: { line: idx, character: Math.max(0, lineText.length - 1) },
            end: { line: idx, character: lineText.length },
          },
          severity: 1,
          source: 'cloud-ide-python',
          message: 'SyntaxError: expected ":" at end of statement',
        });
      }
    });

    return diagnostics;
  }

  getCompletions(uri: string, position: LspPosition): LspCompletionItem[] {
    const doc = this.documents.get(uri);
    if (!doc) return [];

    const lines = doc.text.split('\n');
    const currentLine = lines[position.line] || '';
    const textBeforeCursor = currentLine.slice(0, position.character);

    if (textBeforeCursor.endsWith('console.')) {
      return CONSOLE_MEMBERS;
    }
    if (textBeforeCursor.endsWith('Math.')) {
      return MATH_MEMBERS;
    }
    if (textBeforeCursor.endsWith('JSON.')) {
      return JSON_MEMBERS;
    }

    const items: LspCompletionItem[] = [];
    const seen = new Set<string>();

    const addItem = (item: LspCompletionItem) => {
      if (!seen.has(item.label)) {
        seen.add(item.label);
        items.push(item);
      }
    };

    if (doc.languageId === 'python') {
      for (const kw of PYTHON_KEYWORDS) {
        addItem({ label: kw, kind: 14, detail: 'keyword' });
      }
      addItem({ label: 'print', kind: 3, detail: 'builtin function', insertText: 'print($1)' });
      addItem({ label: 'len', kind: 3, detail: 'builtin function', insertText: 'len($1)' });
      addItem({ label: 'range', kind: 3, detail: 'builtin function', insertText: 'range($1)' });

      const pyDeclRegex = /^\s*(?:def|class)\s+([a-zA-Z_][a-zA-Z0-9_]*)/gm;
      let match: RegExpExecArray | null;
      while ((match = pyDeclRegex.exec(doc.text)) !== null) {
        addItem({ label: match[1], kind: 3, detail: 'local symbol' });
      }
      return items;
    }

    if (doc.languageId === 'typescript' || doc.languageId === 'javascript') {
      for (const kw of TS_KEYWORDS) {
        addItem({ label: kw, kind: 14, detail: 'keyword' });
      }
      addItem({ label: 'console', kind: 9, detail: 'Console API' });
      addItem({ label: 'Math', kind: 9, detail: 'Math built-in' });
      addItem({ label: 'JSON', kind: 9, detail: 'JSON built-in' });
      addItem({ label: 'Promise', kind: 7, detail: 'Promise constructor' });

      const jsDeclRegex = /\b(?:function|const|let|var|interface|type|class)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/g;
      let match: RegExpExecArray | null;
      while ((match = jsDeclRegex.exec(doc.text)) !== null) {
        addItem({ label: match[1], kind: 6, detail: 'workspace symbol' });
      }
      return items;
    }

    return items;
  }

  getHover(uri: string, position: LspPosition): string | null {
    const doc = this.documents.get(uri);
    if (!doc) return null;

    const lines = doc.text.split('\n');
    const line = lines[position.line] || '';
    const left = line.slice(0, position.character).match(/[a-zA-Z0-9_$]+$/)?.[0] || '';
    const right = line.slice(position.character).match(/^[a-zA-Z0-9_$]+/)?.[0] || '';
    const word = left + right;

    if (!word) return null;
    if (HOVER_DOCS[word]) return HOVER_DOCS[word];

    const declRegex = new RegExp(`\\b(function|const|let|interface|type|class|def)\\s+${word}\\b`);
    const match = doc.text.match(declRegex);
    if (match) {
      return `**${word}** — Declared as \`${match[1]}\` in current file.`;
    }

    return null;
  }
}

export const lspService = new LspService();
