import { callFailureText, recordingFailureText } from './call-failure';

const telecaller = { role: 'TELECALLER' as const };
const RAW = 'EXOTEL_401: Unauthorized; (check EXOTEL_HOST — this account may be on the other region than api.in.exotel.com)';

describe('callFailureText', () => {
  it('keeps the provider text for the Admin only', () => {
    expect(callFailureText({ role: 'ADMIN' }, RAW)).toBe(RAW);
    for (const role of ['TELECALLER', 'MANAGER'] as const) expect(callFailureText({ role }, RAW)).not.toMatch(/exotel|401|host/i);
    expect(recordingFailureText(telecaller, 'EXOTEL_RECORDING_403')).toBe('The recording could not be saved.');
  });

  it('says whose phone was busy or not answered', () => {
    expect(callFailureText(telecaller, 'EXOTEL_BUSY (agent phone)')).toBe("The Telecaller's phone was busy.");
    expect(callFailureText(telecaller, 'EXOTEL_NO-ANSWER (customer)')).toBe("The customer's phone was not answered.");
  });

  it('has no text when nothing failed', () => {
    expect(callFailureText(telecaller, null)).toBeNull();
    expect(recordingFailureText(telecaller, null)).toBeNull();
  });
});
