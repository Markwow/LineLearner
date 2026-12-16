// Finds where speech starts in a recording and builds a copy without the dead
// space before it. The uploaded recording itself is never changed.
(function (root) {
    const WINDOW = 0.01;     // loudness is measured every 10 ms
    const RUN = 12;          // look at 120 ms at a time...
    const RUN_MIN = 8;       // ...most of which must be loud, so a tap or click isn't "speech"
    const PRE_ROLL = 0.12;   // keep a little before the onset so soft consonants survive
    const MIN_TRIM = 0.1;    // not worth cutting less than this
    const SILENT = 0.003;    // nothing louder than this: treat as a silent take, leave alone

    // Seconds that can safely be cut from the front (0 = leave it alone).
    function findLeadIn(samples, sampleRate) {
        const size = Math.round(sampleRate * WINDOW);
        const count = Math.floor(samples.length / size);
        if (count < RUN) return 0;

        const levels = new Float32Array(count);
        for (let w = 0; w < count; w++) {
            let sum = 0;
            for (let i = w * size; i < (w + 1) * size; i++) sum += samples[i] * samples[i];
            levels[w] = Math.sqrt(sum / size);
        }

        // Voice level: the loudest 120 ms stretch, so one short click can't set it.
        let voice = 0;
        for (let w = 0; w + RUN <= count; w++) {
            const run = levels.slice(w, w + RUN).sort();
            voice = Math.max(voice, run[RUN - RUN_MIN]);
        }
        if (voice < SILENT) return 0;

        // Room noise: the quietest tenth of the take. The cap means a very noisy
        // take gets left alone rather than having quiet words cut off.
        const noise = levels.slice().sort()[Math.floor(count * 0.1)];
        const threshold = Math.min(Math.max(noise * 3, voice * 0.05), voice * 0.2);

        for (let w = 0; w + RUN <= count; w++) {
            if (levels[w] < threshold) continue;
            let loud = 0;
            for (let i = w; i < w + RUN; i++) if (levels[i] >= threshold) loud++;
            if (loud >= RUN_MIN) {
                const cut = w * WINDOW - PRE_ROLL;
                return cut >= MIN_TRIM ? cut : 0;
            }
        }
        return 0;
    }

    // 16-bit mono WAV: plays everywhere and starts instantly, with no seeking.
    function toWav(samples, sampleRate) {
        const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
        const text = (at, s) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
        text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE');
        text(12, 'fmt '); view.setUint32(16, 16, true);
        view.setUint16(20, 1, true); view.setUint16(22, 1, true);
        view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true); view.setUint16(34, 16, true);
        text(36, 'data'); view.setUint32(40, samples.length * 2, true);
        for (let i = 0; i < samples.length; i++) {
            const s = Math.max(-1, Math.min(1, samples[i]));
            view.setInt16(44 + i * 2, s * 32767, true);
        }
        return new Blob([view.buffer], { type: 'audio/wav' });
    }

    function toMono(buffer) {
        if (buffer.numberOfChannels === 1) return buffer.getChannelData(0);
        const mono = new Float32Array(buffer.length);
        for (let c = 0; c < buffer.numberOfChannels; c++) {
            const data = buffer.getChannelData(c);
            for (let i = 0; i < mono.length; i++) mono[i] += data[i] / buffer.numberOfChannels;
        }
        return mono;
    }

    // Returns { cut, blob }; blob is null when there is nothing to trim.
    async function trimAudio(arrayBuffer) {
        // An offline context can decode without needing a tap first (iOS).
        const buffer = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(arrayBuffer);
        const samples = toMono(buffer);
        const cut = findLeadIn(samples, buffer.sampleRate);
        const blob = cut ? toWav(samples.subarray(Math.round(cut * buffer.sampleRate)), buffer.sampleRate) : null;
        return { cut, blob };
    }

    root.LineTrim = { findLeadIn, trimAudio };
})(typeof window === 'undefined' ? globalThis : window);
