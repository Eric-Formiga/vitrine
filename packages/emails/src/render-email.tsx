import { render } from '@react-email/components';
import type { ReactElement } from 'react';

import type { Email } from './types.js';

/** Gera o HTML e a versão em texto do mesmo modelo: todo e-mail sai com as duas. */
export async function renderEmail(subject: string, element: ReactElement): Promise<Email> {
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { subject, html, text };
}
