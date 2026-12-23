import { describe, it, expect } from 'vitest'
import { safePath } from '@/lib/safe-path'

describe('safePath', () => {
  it('returns / for null / undefined / empty', () => {
    expect(safePath(undefined)).toBe('/')
    expect(safePath(null)).toBe('/')
    expect(safePath('')).toBe('/')
  })

  it('allows internal absolute paths', () => {
    expect(safePath('/dashboard')).toBe('/dashboard')
    expect(safePath('/my-bookings')).toBe('/my-bookings')
    expect(safePath('/foo/bar?q=1')).toBe('/foo/bar?q=1')
    expect(safePath('/coach-poyu?reschedule=abc')).toBe('/coach-poyu?reschedule=abc')
  })

  it('blocks non-absolute paths', () => {
    expect(safePath('dashboard')).toBe('/')
    expect(safePath('foo/bar')).toBe('/')
    expect(safePath('http://evil.com')).toBe('/')
    expect(safePath('https://evil.com')).toBe('/')
    expect(safePath('javascript:alert(1)')).toBe('/')
    expect(safePath('data:text/html,<script>')).toBe('/')
  })

  it('blocks protocol-relative URLs', () => {
    expect(safePath('//evil.com')).toBe('/')
    expect(safePath('//evil.com/foo')).toBe('/')
  })

  it('blocks backslash bypass (browsers normalize /\\foo to //foo)', () => {
    expect(safePath('/\\evil.com')).toBe('/')
    expect(safePath('/\\\\evil.com')).toBe('/')
  })

  it('blocks tab / newline bypass (URL parser strips them → //evil.com)', () => {
    expect(safePath('/\t/evil.com')).toBe('/')
    expect(safePath('/\n/evil.com')).toBe('/')
    expect(safePath('/\r\n/evil.com')).toBe('/')
    expect(safePath('/\t\\evil.com')).toBe('/')
    expect(safePath('/dashboard\t')).toBe('/')
    expect(safePath('/foo\u0000bar')).toBe('/')
    expect(safePath('/foo\u007fbar')).toBe('/')
  })

  it('blocks percent-encoded control characters', () => {
    expect(safePath('/%09/evil.com')).toBe('/')
    expect(safePath('/%0a/evil.com')).toBe('/')
    expect(safePath('/%0D%0A/evil.com')).toBe('/')
    expect(safePath('/foo?x=%00')).toBe('/')
    expect(safePath('/foo%7f')).toBe('/')
  })

  it('blocks encoded slash / backslash right after the leading /', () => {
    expect(safePath('/%2F/evil.com')).toBe('/')
    expect(safePath('/%2fevil.com')).toBe('/')
    expect(safePath('/%5Cevil.com')).toBe('/')
    expect(safePath('/%5c/evil.com')).toBe('/')
  })

  it('still allows normal paths with ordinary encoded characters', () => {
    expect(safePath('/foo?q=%2F')).toBe('/foo?q=%2F')
    expect(safePath('/search?q=a%20b')).toBe('/search?q=a%20b')
    expect(safePath('/coach/%E6%95%99%E7%B7%B4')).toBe('/coach/%E6%95%99%E7%B7%B4')
    expect(safePath('/foo/%2Fbar')).toBe('/foo/%2Fbar')
  })

  it('does NOT block paths that contain // mid-string', () => {
    // Only the prefix matters — /foo//bar is a valid internal path
    expect(safePath('/foo//bar')).toBe('/foo//bar')
  })
})
