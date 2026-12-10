<p align="center">
  <img src="https://raw.githubusercontent.com/porsk/nightjar/main/design/logo/nightjar.svg" alt="Nightjar logo" width="96" height="96">
</p>

# Nightjar

*Verba volant, scripta manent.* Spoken words fly away, written words remain.

[![CI](https://github.com/porsk/nightjar/actions/workflows/ci.yml/badge.svg)](https://github.com/porsk/nightjar/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/porsk/nightjar)](https://github.com/porsk/nightjar/releases)
[![Docker pulls](https://img.shields.io/docker/pulls/porsk/nightjar)](https://hub.docker.com/r/porsk/nightjar)
[![Docker image size](https://img.shields.io/docker/image-size/porsk/nightjar/edge)](https://hub.docker.com/r/porsk/nightjar)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](https://github.com/porsk/nightjar/blob/main/LICENSE)

<p align="center">
  <img src="https://raw.githubusercontent.com/porsk/nightjar/main/docs/media/walkthrough.webp" alt="Walkthrough on a phone: record an entry, see the transcript appear, then browse the timeline, the calendar and the look-backs" width="300">
</p>

**Talk about your day, and your own server writes it down.**
A self-hosted voice and text journal that turns speech into searchable text on your own machine, in Hungarian and English.
Your entries live in your own database. Nothing leaves your server unless you switch on a cloud transcription engine yourself.

<p align="center">
  <a href="https://nightjar-demo.pkrisztian.com"><b>Try the live demo</b></a><br>
  No sign-up: you get a private sample journal in Hungarian or English for 24 hours.
</p>

<table>
  <tr>
    <td><img src="https://raw.githubusercontent.com/porsk/nightjar/main/docs/media/home-phone.webp" alt="Today, with the daily question and the record button, on a phone" width="220"></td>
    <td><img src="https://raw.githubusercontent.com/porsk/nightjar/main/docs/media/voice-entry-phone.webp" alt="A voice entry with its transcript, the word being played highlighted" width="220"></td>
    <td><img src="https://raw.githubusercontent.com/porsk/nightjar/main/docs/media/timeline-phone.webp" alt="The timeline with photos, moods and favourites" width="220"></td>
    <td><img src="https://raw.githubusercontent.com/porsk/nightjar/main/docs/media/calendar-phone.webp" alt="The calendar showing the mood of each day" width="220"></td>
  </tr>
</table>

<p align="center">
  <img src="https://raw.githubusercontent.com/porsk/nightjar/main/docs/media/home-desktop.webp" alt="Nightjar on the desktop: today's question, the record button and the look-backs" width="860">
</p>

## What you get

| | |
|---|---|
| **Voice and text** | Record in the browser with pause and resume, upload an audio file (up to 3 hours or 200 MB, resumable behind any proxy), or just write in Markdown. |
| **Transcribed on your server** | Whisper runs offline in your container, Hungarian and English, with live status. Admins can also switch the installation to a cloud engine (Soniox or Gladia) with an encrypted key. Audio is deleted at the provider after every job. |
| **Transcripts you can fix** | Edit the text, play the recording with the current word highlighted, tap a word to play from there, download the audio. |
| **Search** | Finds words anywhere inside other words across entries and transcripts, with accents and case optional. |
| **Photos** | Add pictures to an entry, browse them in a grid and a viewer, filter for entries that have photos. |
| **Mood and favourites** | Pick a face for the day, star the entries you want to find again. |
| **Journals and filters** | Keep separate journals (dreams, work, anything), move entries between them, filter by journal, dates, mood, favourites or recordings. |
| **Calendar and stats** | A calendar with the mood of each day, monthly numbers, and a stats page with your totals. |
| **Look-backs** | Today shows what you wrote a month ago and a year ago. |
| **Daily question** | A question to answer by voice or in writing, from a built-in library or your own list. |
| **Family accounts** | Several users with roles. Nobody sees anyone else's entries. |
| **Phone and desktop** | An installable web app (PWA) with a light and a dark look, in Hungarian or English. |
| **Easy to run** | One Docker image and one Postgres. Logs, health checks, Prometheus metrics and a backup guide are included. |
| **Demo mode** | Run your own public try-out instance with temporary guest accounts, bot check and daily limits. See the [self-hosting guide](https://github.com/porsk/nightjar/blob/main/docs/self-hosting.md#10-public-demo). |

More is on the [roadmap](https://github.com/porsk/nightjar/blob/main/docs/roadmap.md).

## Quick start

You need Docker. It runs fine on a small home server. Transcription needs about 2 GB of RAM while it works.
Releases are published to Docker Hub as `porsk/nightjar`.

```
cd docker
cp .env.example .env     # set POSTGRES_PASSWORD
docker compose up -d
```

`docker/compose.yaml` uses `porsk/nightjar:latest`. To upgrade only when you choose, pin a version such as
`porsk/nightjar:0.8.1`.

1. Open http://localhost:3000.
2. The first start prints a setup code. Get it with `docker compose logs nightjar`.
3. Create your account, then turn on transcription in Settings. That downloads the speech model (about 560 MB) once.

Putting it on a domain behind Traefik and Cloudflare? See the
[self-hosting guide](https://github.com/porsk/nightjar/blob/main/docs/self-hosting.md). Data lives in the
`nightjar-data` and `nightjar-db` volumes. Back them up: see the
[backup guide](https://github.com/porsk/nightjar/blob/main/docs/backup.md).

## Docs

[Plan on one page](https://github.com/porsk/nightjar/blob/main/docs/plan-summary.md) ·
[Roadmap](https://github.com/porsk/nightjar/blob/main/docs/roadmap.md) ·
[Product](https://github.com/porsk/nightjar/blob/main/docs/product.md) ·
[Architecture](https://github.com/porsk/nightjar/blob/main/docs/architecture.md) ·
[Design](https://github.com/porsk/nightjar/blob/main/docs/design.md) ·
[Decisions](https://github.com/porsk/nightjar/blob/main/docs/decisions.md)

## Development

```
pnpm install
pnpm dev      # server on :3000, web app on :5173
```

See [CONTRIBUTING.md](https://github.com/porsk/nightjar/blob/main/CONTRIBUTING.md). To report a security problem, see
[SECURITY.md](https://github.com/porsk/nightjar/blob/main/SECURITY.md). The screenshots above are made from a sample
journal by `pnpm readme:media`.

## License

[AGPL-3.0](https://github.com/porsk/nightjar/blob/main/LICENSE)
