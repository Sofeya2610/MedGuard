/** The register is published in windows-1251; `File.text()` always assumes UTF-8 and would garble the Cyrillic. */
export async function decodeCsvFile(file: Blob, encoding?: string): Promise<string> {
  const bytes = await file.arrayBuffer();
  if (encoding) return new TextDecoder(encoding).decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1251').decode(bytes);
  }
}
