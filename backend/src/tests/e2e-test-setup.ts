import { request } from './e2e-test-setup'

// Mock request helper for testing
declare global {
  namespace jest {
    interface Matchers<T> {
      toMatchObject(obj: Partial<object>): T
    }
  }
}

// Base URL for API tests
const BASE_URL = 'http://localhost:3000/api'

export const request = async (input: RequestInfo, init?: RequestInit) => {
  const response = await fetch(`${BASE_URL}${typeof input === 'string' ? input : input.path}`, {
    method: input.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Request-Id': init?.headers?.['X-Request-Id'] || 'test-correlation-123',
      ...(init?.body && { body: JSON.stringify(init.body) }),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  })

  const body = await response.json()
  return {
    status: response.status,
    ok: response.ok,
    body,
    headers: Object.fromEntries(response.headers.entries()),
  }
}