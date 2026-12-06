# User stats: books to compare with

Checked on 2026-12-06 for S-28 (user stats and fun comparisons, mockup `design/alkony/027-stats.html`). Short on purpose.
"Counted here" means I counted the words of a public-domain text on this machine. Every number is approximate:
editions, translations and counting rules all differ, so the app always says "kb." / "about" and rounds to the
nearest thousand words or five minutes. We only use titles and counts, never any text from the books.

## Which list the app uses

Decided by the owner (2026-12-06): the list follows the UI language.

| UI language | Books |
|---|---|
| Hungarian | Hungarian classics, mixed with a few world classics everyone in Hungary knows |
| English | World classics only, no Hungarian books |

## Hungarian UI list

| Book | Words (approx.) | Audiobook (approx.) | Source |
|---|---|---|---|
| Toldi (Arany János) | 11,000 | not used | Wikisource word counts per canto (nine of twelve cantos listed, 8,456 words; the other three estimated from page size) |
| A kis herceg (Saint-Exupéry) | 16,000 | 2 h | Words: published counts for English editions range 14,500 to 16,500 ([Bookroo](https://bookroo.com/books/the-little-prince), [TeachingBooks](https://school.teachingbooks.net/tb.cgi?tid=4080)). Audio: unabridged English recordings run 1 h 59 min to 2 h 12 min (Audible listings) |
| A Pál utcai fiúk (Molnár Ferenc) | 41,700 | not used | Counted here from [Project Gutenberg #69689](https://www.gutenberg.org/ebooks/69689) (1916 edition, Hungarian) |
| Harry Potter és a bölcsek köve | 77,000 | 8 h 25 min | Words: 76,944 for the English original, the most repeated count ([wordcounter.net](https://wordcounter.net/blog/tag/harry-potter-word-count)). Audio: Stephen Fry, unabridged ([Audible](https://www.audible.com/pd/Harry-Potter-and-the-Philosophers-Stone-Narrated-by-Stephen-Fry-Audiobook/B0D1CSXB3Z)) |
| A hobbit | 95,000 | 10 h 25 min | Words: 95,356 for the English original ([wordcountertool.net](https://www.wordcountertool.net/word-count-popular-books)). Audio: Andy Serkis, 10 h 24 to 25 min ([Audible](https://www.audible.com/pd/The-Hobbit-Audiobook/0008433844)) |
| Egri csillagok (Gárdonyi Géza) | 131,700 | 17 h 30 min | Words: counted here from Project Gutenberg [#76235](https://www.gutenberg.org/ebooks/76235) (67,555) + [#76236](https://gutenberg.org/ebooks/76236) (64,170), Hungarian, 1901 edition. Audio: LibriVox recording, 17 h 28 min ([LibriVox](https://librivox.app/book/3688)) |
| A Gyűrűk Ura | 481,000 | 65 h | Words: independent tallies give 455,125 to 481,103 for the English original; we use the commonly quoted 481,000 ([Goodreads author blog](https://www.goodreads.com/author_blog_posts/14957388-just-how-long-is-lotr-anyway-word-counts)). Audio: Andy Serkis, 22 h 38 + 20 h 46 + 21 h 52 = 65 h 16 min ([Audible series](https://www.audible.com/series/B009CFOEGK)) |

## English UI list

| Book | Words (approx.) | Audiobook (approx.) | Source |
|---|---|---|---|
| The Little Prince | 16,000 | 2 h | As above |
| Alice's Adventures in Wonderland | 26,500 | not used | Counted here from [Project Gutenberg #11](https://www.gutenberg.org/ebooks/11) (26,464) |
| Harry Potter and the Philosopher's Stone | 77,000 | 8 h 25 min | As above |
| The Hobbit | 95,000 | 10 h 25 min | As above |
| Pride and Prejudice | 122,000 | not used | Commonly quoted 122,000. Counted here from [Project Gutenberg #1342](https://www.gutenberg.org/ebooks/1342): 127,161, but that edition has a long preface |
| The Lord of the Rings | 481,000 | 65 h | As above |

"Not used" means I found no solid length for an unabridged audiobook, so the book only appears in the word list.

## Things to know

- **Hungarian has fewer words for the same text.** It glues endings onto words, so a Hungarian text has noticeably
  fewer words than its English translation. The Hungarian list mixes Hungarian originals (counted in Hungarian) with
  world classics (counted in English). For a fun comparison that's fine, the app says "kb." everywhere, but a Hungarian
  speaker "reaches" an English-counted book a bit later than a fair count would say. Counting the Hungarian translations
  would be fairer, but those texts are under copyright, so no free count exists.
- **Audiobook lengths are for one recording.** Different narrators differ by up to 15% (The Little Prince: 1 h to
  2 h 12 min). The Hungarian list uses the English recordings for the world classics, except Egri csillagok.
- **Hungarian audiobooks.** I found no reliable full length for a Hungarian A Pál utcai fiúk or Toldi recording, so
  they are not in the sound list.
- **Bigger than the list.** Past the last book the app shows a multiple of it ("1,2 × A Gyűrűk Ura").
- **Counting method here:** text between the Gutenberg start and end markers, split on whitespace, tokens with at least
  one letter. Script kept out of the repo (one-off).
