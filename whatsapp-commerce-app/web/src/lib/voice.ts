/** One side of a voice call. The sound goes straight between the two ends; the server only passes on how to connect. */
export interface Voice {
  offer: () => Promise<string>;
  answer: (offer: string) => Promise<string>;
  accept: (answer: string) => Promise<void>;
  mute: (muted: boolean) => void;
  /** Records both people. They first hear the announcement, or two beeps when there is none. */
  record: (announcement: string | null, onPart: (sound: Blob) => void) => CallRecorder;
  close: () => void;
}

export interface CallRecorder {
  pause: () => void;
  /** Goes on in the same recording. Both people hear the announcement again. */
  resume: () => void;
  /** Ends when the last part has been handed over. */
  finish: () => Promise<void>;
}

const PART = 10_000; // How much is lost at most when the computer switches off.
const SOUNDS = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4'];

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

/** Waits until the other side can hear something. */
const connected = (peer: RTCPeerConnection) =>
  new Promise<void>((done) => {
    const check = () => {
      if (peer.connectionState !== 'connected') return;
      clearTimeout(timer);
      done();
    };
    const timer = setTimeout(done, 8000);
    peer.addEventListener('connectionstatechange', check);
    check();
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
  let customer: MediaStream | null = null;
  let onCustomer = () => {};
  let recording: CallRecorder | null = null;
  stream.getTracks().forEach((track) => peer.addTrack(track, stream));
  peer.ontrack = ({ streams }) => {
    customer = streams[0] ?? null;
    if (!silent) speaker.srcObject = customer;
    onCustomer();
  };
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === 'failed') onLost?.();
  };
  const describe = async (description: RTCSessionDescriptionInit) => {
    await peer.setLocalDescription(description);
    await listed(peer);
    return peer.localDescription!.sdp;
  };

  function record(announcement: string | null, onPart: (sound: Blob) => void): CallRecorder {
    const studio = new AudioContext();
    const tape = new MediaStreamAudioDestinationNode(studio, { channelCount: 1 });
    const own = studio.createMediaStreamSource(stream);
    own.connect(tape);
    onCustomer = () => customer && void studio.createMediaStreamSource(customer).connect(tape);
    onCustomer();

    const type = SOUNDS.find((sound) => MediaRecorder.isTypeSupported(sound));
    const recorder = new MediaRecorder(tape.stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 32_000 });
    recorder.ondataavailable = ({ data }) => data.size && onPart(data);
    recorder.start(PART);

    let hush = () => {};
    /** Plays the announcement to the customer, to the person on the call and on the recording. */
    const announce = async () => {
      let wanted = true;
      const playing: AudioScheduledSourceNode[] = [];
      hush = () => {
        wanted = false;
        playing.forEach((sound) => sound.stop());
      };
      const words = announcement && (await fetch(announcement).then((r) => r.arrayBuffer()).then((bytes) => studio.decodeAudioData(bytes)).catch(() => null));
      await connected(peer);
      if (!wanted || studio.state === 'closed') return;
      // For as long as it lasts, the customer hears the microphone and the announcement together.
      const line = new MediaStreamAudioDestinationNode(studio, { channelCount: 1 });
      own.connect(line);
      const say = (sound: AudioScheduledSourceNode, loudness: number, from: number, to?: number) => {
        const volume = new GainNode(studio, { gain: loudness });
        sound.connect(volume);
        for (const place of [line, tape, studio.destination]) volume.connect(place);
        sound.start(studio.currentTime + from);
        if (to) sound.stop(studio.currentTime + to);
        playing.push(sound);
        return new Promise((done) => sound.addEventListener('ended', done));
      };
      const sender = peer.getSenders()[0]!;
      await sender.replaceTrack(line.stream.getAudioTracks()[0]!);
      const beep = () => new OscillatorNode(studio, { frequency: 1400 });
      await (words ? say(new AudioBufferSourceNode(studio, { buffer: words }), 1, 0.2) : Promise.all([say(beep(), 0.25, 0.2, 0.45), say(beep(), 0.25, 0.7, 0.95)]));
      await sender.replaceTrack(stream.getAudioTracks()[0]!);
      own.disconnect(line);
    };
    const tell = () => void announce().catch(() => {}); // The call may end in the middle of it.
    tell();

    const over = new Promise<void>((done) => {
      recorder.onstop = () => {
        onCustomer = () => {};
        void studio.close();
        done();
      };
    });
    recording = {
      pause() {
        hush();
        if (recorder.state === 'recording') recorder.pause();
      },
      resume() {
        if (recorder.state !== 'paused') return;
        recorder.resume();
        tell();
      },
      finish() {
        hush();
        if (recorder.state !== 'inactive') recorder.stop();
        return over;
      },
    };
    return recording;
  }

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
    record,
    close() {
      onLost = undefined;
      void recording?.finish();
      peer.close();
      stream.getTracks().forEach((track) => track.stop());
      speaker.srcObject = null;
      void context?.close();
    },
  };
}
