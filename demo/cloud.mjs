// Made-up chats of Claude Code in the cloud for the sample version.
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export function sampleCloud(now) {
  const chat = (n, title, repo, branch, start, turns, more) => ({ id: `session_01Sample${String(n).padStart(14, '0')}`, title, repo, branch, lines: turns.map(([by, text, minutes, x]) => ({ by, text, at: start + minutes * MIN, ...x })), ...more });
  const steps = (done) => ['Read the current start-up code', 'Take 200 readings at rest', 'Store the offset on the card', 'Test with a cold sensor'].map((s, i) => [s, i < done ? 'completed' : i === done ? 'in_progress' : 'pending']);
  return { chats: [
    chat(1, 'Zero the pressure sensor at start-up', 'sample/sensor-logger', 'claude/zero-pressure', now - 9 * MIN, [
      ['you', 'The readings are off by about 0.4 kPa when the board starts cold. Can it zero itself at start-up?', 0],
      ['claude', 'Yes. I’ll average the first 200 readings while nothing is connected and subtract that from then on.', 1, { more: true }],
      ['claude', '', 2, { steps: steps(1) }],
      ['you', 'Please keep the old offset if the sensor is already under pressure.', 4, { midway: true }],
      ['claude', 'Good point. If the first readings are above 1 kPa, I’ll use the last stored offset instead.', 5, { more: true }],
      ['claude', '', 6, { steps: steps(2) }],
      ['claude', 'The offset is stored on the card now. I’m testing it with readings from a cold start.', 9.2, { more: true }],
      ['claude', '', 9.3, { steps: steps(3) }],
      ['claude', 'Done. The board zeroes itself in 0.2 seconds, and a cold start now reads within 0.02 kPa. If the sensor is already under pressure, it keeps the last offset.\n\nShall I open a pull request?', 11],
      ], { next: ['The pull request is open. It changes two files and adds one test.'] }),
    chat(2, 'Make the event photos load faster', 'sample/robotics-site', 'claude/smaller-photos', now - 3.4 * HOUR, [
      ['you', 'The photo page takes 9 seconds on my phone. Make it faster without making the photos look worse.', 0],
      ['claude', 'The page loads all 48 photos at full size, 212 MB in total. I’ll make three sizes of each and load only what’s on the screen.', 2, { more: true }],
      ['claude', 'The page now loads in 1.1 seconds on a phone and needs 1.8 MB for the first screen. The full-size photos open when you tap one.', 21],
    ], { next: ['I’ve added a short note to the readme on how to add new photos.'] }),
    chat(3, 'Compare three pressure sensors', null, null, now - 1.2 * DAY, [
      ['you', 'Compare the MPX5010, the HSC series and the BMP390 for measuring airway pressure up to 6 kPa.', 0],
      ['claude', 'For airway pressure, the HSC series fits best.\n\n- **HSC**: gauge pressure, ranges from 2.5 kPa up, about 0.25 % accuracy, I²C or SPI\n- **MPX5010**: 0 to 10 kPa, analog, about 5 % accuracy, so it needs calibration\n- **BMP390**: measures absolute air pressure and has no port, so it doesn’t suit this\n\nShould I look for one with a 6 kPa range in stock?', 3],
    ]),
  ] };
}
