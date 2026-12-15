# Import an earlier board

cut0 can import the decisions, answers and media of an earlier review board running on the same
Mac. The import is the lead's: the command reads the lead's token from the data folder.

```sh
node bin/cut0.mjs import-board --project demo --from http://127.0.0.1:4747
```

- The board's posts are read with GET only.
- Decisions come in with their options and versions.
- Answers and comments come in as relayed precedents in the owner's words.
- Media comes in as assets by reference: the bytes stream past to make the content id and are not
  kept. Held media is not fetched.
- Everything imported is class P, private to the owner unless the owner shares it.

Run again, the import writes only what is new.
