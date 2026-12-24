/** One side of a voice call. The sound goes straight between the two ends; the server only passes on how to connect. */
export interface Voice {
  offer: () => Promise<string>;
  answer: (offer: string) => Promise<string>;
  accept: (answer: string) => Promise<void>;
  mute: (muted: boolean) => void;
  close: () => void;
}

/** Waits until the browser has listed the ways it can be reached, because they are sent all at once. */
const listed = (peer: RTCPeerConnection) =>
  new Promise<void>((done) => {
    if (peer.iceGatheringState === 'complete') return done();
    const timer = setTimeout(done, 2500);
    peer.addEventListener('icegatheringstatechange', () => {
      if (peer.iceGatheringState !== 'complete') return;
      clearTimeout(timer);
      done();
    });
  });

/** `silent` joins without a microphone or sound, for a practice call to yourself on one device. */
export async function openVoice({ silent = false, onLost }: { silent?: boolean; onLost?: () => void } = {}): Promise<Voice> {
  let stream: MediaStream;
  let context: AudioContext | null = null;
  if (silent) {
    context = new AudioContext();
    stream = context.createMediaStreamDestination().stream;
  } else {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Calls need a secure (https) address.');
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).catch(() => {
      throw new Error('Allow the microphone in your browser, then try again.');
    });
  }
  const peer = new RTCPeerConnection();
  const speaker = new Audio();
  speaker.autoplay = true;
  stream.getTracks().forEach((track) => peer.addTrack(track, stream));
  peer.ontrack = ({ streams }) => {
    if (!silent) speaker.srcObject = streams[0] ?? null;
  };
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === 'failed') onLost?.();
  };
  const describe = async (description: RTCSessionDescriptionInit) => {
    await peer.setLocalDescription(description);
    await listed(peer);
    return peer.localDescription!.sdp;
  };
  return {
    offer: async () => describe(await peer.createOffer()),
    async answer(offer) {
      await peer.setRemoteDescription({ type: 'offer', sdp: offer });
      return describe(await peer.createAnswer());
    },
    accept: async (answer) => {
      if (peer.signalingState === 'have-local-offer') await peer.setRemoteDescription({ type: 'answer', sdp: answer });
    },
    mute: (muted) => stream.getAudioTracks().forEach((track) => (track.enabled = !muted)),
    close() {
      onLost = undefined;
      peer.close();
      stream.getTracks().forEach((track) => track.stop());
      speaker.srcObject = null;
      void context?.close();
    },
  };
}
