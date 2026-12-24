// Without this enhancement the poster and native controls still work, including sound.
for (const player of document.querySelectorAll<HTMLElement>('[data-home-tour]')) {
  const video = player.querySelector('video')!;
  const controls = player.querySelector<HTMLElement>('.controls')!;
  const play = controls.querySelector<HTMLButtonElement>('[data-play]')!;
  const sound = controls.querySelector<HTMLButtonElement>('[data-sound]')!;
  const screen = controls.querySelector<HTMLButtonElement>('[data-screen]')!;
  const seek = controls.querySelector('input')!;
  const time = controls.querySelector('span')!;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const playLabel = play.getAttribute('aria-label')!;
  const soundLabel = sound.getAttribute('aria-label')!;
  const screenLabel = screen.getAttribute('aria-label')!;

  function mark(button: HTMLButtonElement, active: boolean, label: string) {
    button.classList.toggle('active', active);
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  const showPlaying = () => mark(play, !video.paused, video.paused ? playLabel : play.dataset.pause!);
  const showSound = () => mark(sound, !video.muted, video.muted ? soundLabel : sound.dataset.mute!);
  const showScreen = () => {
    const full = document.fullscreenElement === player;
    mark(screen, full, full ? screen.dataset.exit! : screenLabel);
  };
  const clock = (t: number) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  const showTime = () => {
    if (!Number.isFinite(video.duration)) return;
    seek.max = String(video.duration);
    seek.value = String(video.currentTime);
    time.textContent = clock(video.currentTime) + ' / ' + clock(Math.round(video.duration));
    seek.setAttribute('aria-valuetext', time.textContent);
  };

  // A blocked autoplay keeps its Play button. A visitor's Pause survives scrolling or switching tabs.
  let requested = !reduced.matches;
  let visible = false;
  function updatePlayback() {
    if (requested && visible && !document.hidden) {
      void video.play().catch(showPlaying);
    } else {
      video.pause();
    }
  }
  function toggle() {
    requested = video.paused;
    updatePlayback();
  }

  play.addEventListener('click', toggle);
  video.addEventListener('click', toggle);
  video.addEventListener('play', showPlaying);
  video.addEventListener('pause', showPlaying);
  video.addEventListener('ended', () => { requested = false; });
  video.addEventListener('volumechange', showSound);
  video.addEventListener('timeupdate', showTime);
  video.addEventListener('loadedmetadata', showTime);
  seek.addEventListener('input', () => { video.currentTime = seek.valueAsNumber; });
  controls.querySelector('[data-replay]')!.addEventListener('click', () => {
    video.currentTime = 0;
    requested = true;
    updatePlayback();
  });
  sound.addEventListener('click', () => {
    video.muted = !video.muted;
    if (!video.muted && video.paused) toggle();
  });

  const nativeVideo = video as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
  screen.hidden = !document.fullscreenEnabled && !nativeVideo.webkitEnterFullscreen;
  screen.addEventListener('click', () => {
    if (!document.fullscreenEnabled) nativeVideo.webkitEnterFullscreen?.();
    else if (document.fullscreenElement) void document.exitFullscreen();
    else void player.requestFullscreen().catch(() => { screen.hidden = true; });
  });
  document.addEventListener('fullscreenchange', showScreen);

  video.controls = false;
  controls.hidden = false;
  showPlaying();
  showSound();
  showScreen();
  video.loop = !reduced.matches;
  reduced.addEventListener('change', () => {
    video.loop = !reduced.matches;
    if (reduced.matches) {
      requested = false;
      updatePlayback();
    }
  });
  document.addEventListener('visibilitychange', updatePlayback);
  new IntersectionObserver(([entry]) => {
    visible = entry!.isIntersecting;
    updatePlayback();
  }).observe(player);
}
