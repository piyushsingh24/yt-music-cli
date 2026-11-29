/**
 * Splits a byte/string stream into complete newline-delimited lines.
 * Handles CRLF, and never emits a partial trailing line until flush().
 */
export class LineBuffer {
  private buffer = '';

  push(chunk: string): string[] {
    this.buffer += chunk;
    const lines: string[] = [];
    let index = this.buffer.indexOf('\n');
    while (index !== -1) {
      const line = this.buffer.slice(0, index).replace(/\r$/, '');
      this.buffer = this.buffer.slice(index + 1);
      if (line.length > 0) lines.push(line);
      index = this.buffer.indexOf('\n');
    }
    return lines;
  }

  flush(): string[] {
    if (this.buffer.length === 0) return [];
    const line = this.buffer.replace(/\r$/, '');
    this.buffer = '';
    return line.length > 0 ? [line] : [];
  }
}
