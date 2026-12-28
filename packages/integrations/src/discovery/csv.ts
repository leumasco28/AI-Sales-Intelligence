/**
 * Parser CSV mínimo compatible con RFC 4180: comillas dobles, comas y saltos
 * de línea dentro de campos entre comillas, comillas escapadas ("") y CRLF/LF.
 * Las claves de cabecera se normalizan a minúsculas y los saltos internos a LF.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const pushField = (): void => {
    row.push(field);
    field = '';
  };

  const pushRow = (): void => {
    if (row.length > 1 || (row[0] ?? '').trim().length > 0) rows.push(row);
    row = [];
  };

  const input = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i] as string;

    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      pushField();
    } else if (char === '\n') {
      pushField();
      pushRow();
    } else if (char === '\r') {
      // Ignorado: el \n siguiente cierra la fila.
    } else {
      field += char;
    }
  }

  if (field.length > 0 || row.length > 0) {
    pushField();
    pushRow();
  }

  if (rows.length === 0) return [];

  const header = (rows[0] ?? []).map((name) => name.trim().toLowerCase());
  return rows.slice(1).map((values) => {
    const record: Record<string, string> = {};
    header.forEach((key, index) => {
      if (key.length > 0) record[key] = (values[index] ?? '').trim();
    });
    return record;
  });
}
