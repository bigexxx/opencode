//! Local microphone spectrum and elapsed time. Only the worker sees PCM; the
//! toolbar's live values update without rebuilding the composer or moving the timeline.

use std::cell::Cell;
use std::f32::consts::TAU;
use std::sync::OnceLock;

use opencode_ui::{palette::Pal, style::UI_MED};
use rune::{Direction, El, Live, LiveText, el, row, text};

use crate::{Attempt, Dictation, DictationHost, Event, Heard, Phase, Recording, step};

pub(super) fn start_recording(d: &mut Dictation, attempt: Attempt, record: Recording) {
    let (cmd, rx) = std::sync::mpsc::channel();
    let (heard, waker) = (d.heard.clone(), d.waker.clone());
    let wakes = waker.get().is_some();
    std::thread::spawn(move || {
        record(&rx, &mut |h| {
            let mut queue = heard.lock().unwrap_or_else(|e| e.into_inner());
            // Keep only the newest frame if the window didn't paint between samples.
            if let Heard::Spectrum(levels) = h
                && let Some((id, Heard::Spectrum(last))) = queue.last_mut()
                && *id == attempt
            {
                *last = levels;
                return;
            }
            queue.push((attempt, h));
            drop(queue);
            if let Some(wake) = waker.get() {
                wake();
            }
        });
    });
    step(d, Event::ThreadStarted { attempt, cmd, wakes });
}

/// One 64 ms window of DictationMic's 16 kHz mono stream. The original composer's
/// 24 quarter-octave bands span 100–6400 Hz, rounded to the closest FFT bins.
pub fn spectrum(samples: &[i16; 1024]) -> [u8; 24] {
    static WINDOW: OnceLock<[f32; 1024]> = OnceLock::new();
    let window = WINDOW.get_or_init(|| {
        std::array::from_fn(|i| (1.0 - (TAU * i as f32 / 1024.0).cos()) / (512.0 * 32768.0))
    });
    let mut frame = std::array::from_fn(|i| f32::from(samples[i]) * window[i]);
    let bins = microfft::real::rfft_1024(&mut frame);
    const EDGES: [usize; 25] = [
        6, 8, 9, 11, 13, 15, 18, 22, 26, 30, 36, 43, 51, 61, 72, 86, 102, 122, 145, 172, 205, 244, 290, 344, 410,
    ];
    std::array::from_fn(|i| {
        let power = bins[EDGES[i]..EDGES[i + 1]].iter().map(|b| b.norm_sqr()).fold(0.0, f32::max);
        // Map -80..-20 dBFS to the visible range, keeping room for quiet speech.
        let level = ((10.0 * power.max(1e-8).log10() + 80.0) / 60.0).min(1.0);
        (255.0 * level * level).round() as u8
    })
}

pub(crate) struct Meter {
    start: f64,
    seconds: Cell<u64>,
    elapsed: LiveText,
    bars: [Live<[f32; 4]>; 24],
}

impl Meter {
    pub(crate) fn new(start: f64) -> Box<Self> {
        Box::new(Self {
            start,
            seconds: Cell::new(0),
            elapsed: LiveText::new("0:00"),
            bars: std::array::from_fn(|i| Live::new([i as f32 * 6.0, 13.0, 4.0, 2.0])),
        })
    }

    pub(crate) fn next_second(&self) -> f64 {
        self.start + (self.seconds.get() + 1) as f64
    }

    pub(crate) fn tick(&self, now: f64) {
        let seconds = (now - self.start) as u64;
        if self.seconds.replace(seconds) != seconds {
            self.elapsed.set(format!("{}:{:02}", seconds / 60, seconds % 60));
        }
    }

    pub(crate) fn update(&self, levels: [u8; 24]) {
        for (bar, level) in self.bars.iter().zip(levels) {
            let [x, _, w, last] = bar.get();
            let h = (2.0 + f32::from(level) * (24.0 / 255.0)).max(last * 0.7);
            bar.set([x, (28.0 - h) / 2.0, w, h]);
        }
    }
}

/// Take the pickers' space while recording, leaving Stop and Send in place.
pub fn monitor(host: &dyn DictationHost, p: &Pal) -> Option<El> {
    let Phase::Listening { meter: Some(meter), .. } = &host.dictation().phase else { return None };
    let graph = el().key("dictation-spectrum").size(142.0, 28.0).shrink().min_w(0.0)
        .dir(Direction::Ltr).clip_soft(0.0).a11y_hidden()
        .children(meter.bars.iter().map(|bar| {
            el().absolute(0.0, 0.0).size(4.0, 2.0).radius(2.0).fill(p.accent).live_rect(bar)
        }));
    Some(row().key("dictation-monitor").transition(rune::Transition::none())
        .grow(1.0).shrink().min_w(0.0).h(28.0)
        .instant_changes().px(8.0).gap(10.0).center_y().inert()
        .child(el().size(8.0, 8.0).radius(4.0).fill(p.danger))
        .child(text("0:00").key("dictation-time").dir(Direction::Ltr)
            .font(UI_MED.features("\"tnum\"")).color(p.text).live_text(&meter.elapsed))
        .child(graph))
}
