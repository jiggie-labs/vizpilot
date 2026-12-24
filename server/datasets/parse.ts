import { ParseError, parseUpload as parse, type Limits, type Table } from '../../shared/parse';
import { HttpError } from '../http/errors';

export { cleanHeaders, type Limits, type Table } from '../../shared/parse';

/** A .csv, .tsv or .json upload as text cells. Throws a 400 or 413 with words for the person. */
export function parseUpload(filename: string, data: Buffer, limits: Limits): Table {
  try {
    return parse(filename, data, limits);
  } catch (error) {
    if (error instanceof ParseError) throw new HttpError(error.status, error.status === 413 ? 'too_large' : 'invalid', error.message);
    throw error;
  }
}
