import { keepScheduled } from './jobs.service';

describe('keepScheduled (F-830)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('registers now and every 5 minutes, so a Redis that forgot the jobs gets them back', async () => {
    const register = jest.fn().mockResolvedValue(undefined);
    const t = keepScheduled(register, jest.fn());
    expect(register).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(register).toHaveBeenCalledTimes(3);
    clearInterval(t);
  });

  it('returns at once and does not pile up while Redis does not answer; a failure is reported and tried again', async () => {
    const waiting = jest.fn(() => new Promise(() => undefined));
    clearInterval(keepScheduled(waiting, jest.fn()));
    const stuck = keepScheduled(waiting, jest.fn());
    await jest.advanceTimersByTimeAsync(30 * 60_000);
    expect(waiting).toHaveBeenCalledTimes(2);
    clearInterval(stuck);
    const failing = jest.fn().mockRejectedValue(new Error('down'));
    const onError = jest.fn();
    const t = keepScheduled(failing, onError);
    await jest.advanceTimersByTimeAsync(5 * 60_000);
    expect(onError).toHaveBeenCalledTimes(2);
    clearInterval(t);
  });
});
