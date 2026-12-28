# Open questions

Choices made to keep building, 2026-12-23. Each has the default that was taken. Change any of them.

1. **Name.** "VizPilot" is a placeholder (services `vizpilot` and `vizpilot-agents`, short link jf4.dev/vizpilot). The repo is `vizpilot`. Keep it?
2. **Treelike is a rewrite, not a port,** and stays one: the original's code can't be used ([design](design.md#treelike)). For its compare and merge features ([issue #15](https://github.com/joeflack4/vizpilot/issues/15)), should we write our own or use Sigfried's [supergroup](https://github.com/Sigfried/supergroup) 2.0 (MIT), which has a compare? vizkit imports nothing from outside itself today.
3. **The world dataset.** The MySQL "world" sample that TreeLike's demo uses has no clear licence, so the samples use the CIA World Factbook and GeoNames instead. Is the MySQL file fine to ship for you?
4. **Charts are drawn with two libraries.** Observable Plot for the 14 axis charts, D3 for pie, donut, radar, treemap, sunburst and Treelike. vizkit itself has no drawing code. All D3 would mean more code for the same result. OK?
5. **Upload limits.** 50,000 rows, 20 columns, 10 MB, from your notes. Is 20 columns too tight for real files?
6. **What kind of data to focus on.** Samples cover countries, cities, health (US causes of death), labour (occupations, unemployment), books, penguins, weather. Healthcare as the focus?
7. **Examples are read-only and opened as a copy.** Every user gets their own copy with the history and conversation. Should people also be able to share their own visualizations with each other?
8. **The model.** DeepSeek V4.1 Flash through Hugging Face (as Sharkboard), about 7 seconds and well under a cent a question, capped at $0.75 a day. The built-in rule-based assistant answers if the service is down. Claude is a later comparison (issue filed).
9. **History and filters by click.** A click on a bar offers "Keep only this / Exclude this", which becomes a step. Is that the right default, or should a click only highlight?
10. **Sign-in.** Email and password work. Google and GitHub are built but need OAuth clients (5 minutes each, in your accounts). Which do you want on? Before turning Google on, also enable "Session age claims" for its client, or accounts without a password can't delete themselves ([design](design.md#deleting-an-account-without-a-password)).

## Using it without an account, 2026-12-24

11. **Shared computers.** Work a guest leaves in a browser moves into whichever account signs in next there. The sign-in page says so. Should it ask first, with a choice to leave or delete it?
12. **The account page** opens on Sign up, also from the old `/login` address; `/signin` is the sign-in form. A session that runs out goes straight to Sign in. OK?
13. **Telling people an address has an account** was asked for, and it does reveal who is registered. Verifying addresses at sign-up (issue #3) would allow the same help by email without revealing it.
