# Your own translations

Put your files here (folders are fine) and start the site again: `scripts/start.sh`. They show up in the reader, in the
list of translations and in the search. Taken out of here, they are gone from the site at the next start.

The format is SuttaCentral's (Bilara): one file per text, the name says which text, language and translator:

`dn22_translation-en-anna.json`

```json
{
  "dn22:1.1": "So I have heard. ",
  "dn22:1.2": "At one time the Buddha was staying in the land of the Kurus… "
}
```

- The line numbers are those of the Pali text on the site (`/dn22`): a line you have not translated is simply left out.
- The translator's name: Latin letters and digits, one that the site does not have yet for that text.
- What could not be taken, and why, is printed at the start.
- Another folder: `DG_MY_TRANSLATIONS=/path/to/folder scripts/start.sh`

Git does not see what you put here, so an update of the site does not touch it.
