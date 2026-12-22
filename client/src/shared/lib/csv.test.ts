import { describe, expect, it } from 'vitest';
import { decodeCsvFile } from './csv';

const blob = (bytes: number[]) => ({ arrayBuffer: async () => new Uint8Array(bytes).buffer }) as unknown as Blob;

describe('decodeCsvFile', () => {
  it('reads windows-1251 without being told the encoding', async () => {
    expect(await decodeCsvFile(blob([0xd1, 0xea, 0xeb, 0xe0, 0xe4]))).toBe('Склад');
  });
  it('keeps UTF-8 as is', async () => {
    expect(await decodeCsvFile(blob([...new TextEncoder().encode('Склад')]))).toBe('Склад');
  });
});
