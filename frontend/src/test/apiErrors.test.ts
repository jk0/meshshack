import { describe, expect, it } from 'vitest';

import { describeErrorResponse } from '../api';

const res = (status: number, statusText = '', contentType = '') => ({
  status,
  statusText,
  headers: new Headers(contentType ? { 'content-type': contentType } : {}),
});

describe('describeErrorResponse', () => {
  it('uses the FastAPI detail', () => {
    expect(describeErrorResponse(res(404), '{"detail":"Contact not found"}')).toBe(
      'Contact not found'
    );
  });

  it('summarizes a proxy HTML page while RemoteTerm restarts', () => {
    const page = '<!DOCTYPE html><html><title>502: Bad gateway</title></html>';
    const message = describeErrorResponse(res(502, 'Bad Gateway', 'text/html'), page);
    expect(message).toBe(
      'RemoteTerm could not be reached (HTTP 502 Bad Gateway). It may be restarting; try again in a moment.'
    );
    expect(describeErrorResponse(res(500), page)).toBe('HTTP 500');
  });

  it('keeps short plain text and cuts long text', () => {
    expect(describeErrorResponse(res(500), 'boom')).toBe('boom');
    expect(describeErrorResponse(res(500), 'x'.repeat(400))).toHaveLength(301);
  });
});
