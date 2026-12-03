import { FIXTURES, type ChannelStateV1, type FixtureId } from 'devtools-bridge';

// Specs read the reason from the fixture so its wording can change without touching them.
export function registryReasonOf(id: FixtureId): string {
  const channel: ChannelStateV1 = FIXTURES[id].channels.nativeFederationGlobals;
  if (channel.state === 'available') {
    throw new Error(`fixture ${id} has a readable registry`);
  }
  return channel.reason;
}
