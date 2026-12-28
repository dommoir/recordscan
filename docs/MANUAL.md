# RecordScan: the full manual

This is the long reference for using, selling, alerts and troubleshooting. If you are setting up for the first time, start with the [plain-English setup guide](https://github.com/dommoir/recordscan/blob/main/GUIDE.md) instead.

Photograph a record label on your phone. Claude reads it, Discogs finds the pressing, and the record goes into a log you can download as a spreadsheet. A Collection tab shows everything in your Discogs collection with prices.

This is your own private copy. Your keys, your log and your passphrase stay with you. Nobody else can see them.

RecordScan is free. If it saves you time, [buy the maker a coffee](https://buymeacoffee.com/realhouseradio).

## Start here

**New to all this? Follow the plain-English [setup guide](https://github.com/dommoir/recordscan/blob/main/GUIDE.md).** It might look daunting, but it isn't. Put the kettle on and give it 20 to 30 minutes. It covers every account, key and click, with links.

The button below does the hard part for you. It puts your own private copy on Netlify and asks for three settings: a passphrase, your Discogs token and your Anthropic key. Nobody else gets access to your keys or your records.

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/dommoir/recordscan)

## Setting up by hand (the zip way)

Prefer to skip the button? This does the same job with the zip.

1. Get a **Discogs token** and an **Anthropic API key** (step 1).
2. Drag the zip onto **Netlify Drop** (step 2).
3. Add three **environment variables**, then drag the zip on again (step 3).
4. Open your Netlify address on your phone, sign in, set up Face ID, and scan (step 4).

Allow about 10 minutes the first time. The detail is below, with what you should see at each step.

## What you need

| Account | Cost | Why |
| --- | --- | --- |
| Discogs (discogs.com) | Free | The record database, and your collection |
| Anthropic API (platform.claude.com) | Pay as you go | Claude reads the photo of the label |
| Netlify (netlify.com) | Free plan is fine | Hosts the app at your own web address |

The Anthropic API is separate from a Claude chat subscription. A chat subscription does not give you API access, and you need to add credit to the API account.

## Step 1: Get your two keys

### Discogs personal access token

1. Log in at discogs.com.
2. Go to **Settings**, then **Developers**.
3. Click **Generate new token**.
4. Copy the long string of letters and numbers that appears.

You should now see a token listed on the page. Ignore the "Consumer Key" and "Consumer Secret" if you see them. RecordScan does not use those. Only the personal access token works here.

Treat the token like a password. Anyone who has it can act on your Discogs account.

### Anthropic API key

1. Go to platform.claude.com and create an account, or sign in.
2. Open the **Billing** section (under Settings) and add a card and some credit. The key will not work until credit has been added. A small amount goes a long way, because each label read is a single short request.
3. In the same Settings area, find **Limits** and set a monthly spend limit, so a mistake can never run up a large bill.
4. Go to **API keys** and click **Create key**. Give it a name like "RecordScan".
5. Copy the key straight away. It is only shown once. If you lose it, create a new one.

Console menu names move around from time to time. If something is not where this says, look for Billing, Limits and API keys in the console's Settings area.

## Step 2: Put it on Netlify

1. Go to netlify.com and sign up or log in. The free plan is fine.
2. While logged in, go to **app.netlify.com/drop**. From your Netlify dashboard, you can also look for **Add new project** and then the option to deploy manually.
3. Drag the zip file you were sent straight onto the page. You do not need to unzip it. If you prefer, unzip it and drag the folder instead.
4. Wait. Netlify installs what the app needs and then publishes it. This takes a minute or two.

You should now see a live address, something like `random-name-1234.netlify.app`. If you open it now, the page will load but the app will say it needs a passphrase to be set up. That is expected. You add the settings next.

Every Netlify site needs a name nobody else has, so you cannot reuse `recordscan` (that one belongs to the maker). Netlify picks a random name for you, which is fine. To choose your own, open the site in Netlify, then **Site configuration**, then **Change site name**, and add something personal like `recordscan-sam`. If it says the name is taken, try another. Your address changes to match, so use the new one for your phone's Home Screen and for the cron address in the sales alerts section.

Make sure you are logged in when you drop the zip, so the project belongs to your account. A project made without logging in has to be claimed first before you can add settings.

## Step 3: Add your settings, then drop the zip again

1. In Netlify, open your project and go to **Project configuration** > **Environment variables**. Older Netlify screens call this **Site configuration**.
2. Click **Add a variable** and add these three, one at a time:

| Name | Value |
| --- | --- |
| `ANTHROPIC_API_KEY` | the key from Anthropic |
| `DISCOGS_TOKEN` | the token from Discogs |
| `ACCESS_PIN` | a passphrase of 12 or more characters, such as three or four ordinary words. The setting keeps its old name. Longer is stronger |

Paste each value with no spaces before or after, and no quote marks.

3. Go to your project's **Deploys** page and drag the same zip onto it again. This is how Netlify picks up the new settings.

**Optional settings**

You only need these for the features you use. Leave any of them out and the app works without that feature. Add or change one, then deploy again so Netlify picks it up.

*Selling and posting* - only if you sell on Discogs and post with Royal Mail

| Name | What it does |
| --- | --- |
| `CLICKDROP_API_KEY` | Your Royal Mail Click & Drop key. Sends orders to Click & Drop and spots when they are despatched. Skip it if you do not post with Click & Drop. See [Click & Drop direct](#click--drop-direct-optional) |
| `CURRENCY` | Currency for prices, for example `GBP`, `USD` or `EUR`. Defaults to GBP |
| `ADD_TO_DISCOGS_DEFAULT` | Set to `true` to tick "Add to Discogs" automatically |

*Timer, alerts and email* - only if you want sale alerts and automatic checks

| Name | What it does |
| --- | --- |
| `CRON_KEY` | A long random string of your own. Lets the timer (cron-job.org) and the Gmail script talk to your copy. Needed for sale alerts, auto-despatch and QR emails. See [Set up the ten-minute timer](#set-up-the-ten-minute-timer) |
| `GMAIL_SCRIPT_URL` | The web app address of your Gmail script, so the app can ask for new Royal Mail QR emails when it opens. Needs `CRON_KEY`. See [Royal Mail QR codes by email](#royal-mail-qr-codes-by-email-optional) |
| `VAPID_SUBJECT` | Your email for phone alerts, written as `mailto:you@example.com`. Apple uses it to reach you if alerts go wrong. Defaults to your site address, which works for most people |

*Fine tuning* - most people never touch these

| Name | What it does |
| --- | --- |
| `CLAUDE_MODEL` | The model that reads photos. Defaults to `claude-haiku-5-5`, which is fast and cheap. Set it to `claude-sonnet-5-5` for a more careful read of hard labels |
| `PHOTO_SHORTEN` | Set to `off` to send full photo links in buyer messages instead of short is.gd ones |
| `UPDATE_REPO` | Where the app looks for newer versions, for example `yourname/yourrepo`. Defaults to the original |
| `HELLO_URL` | Where this copy sends its hello. Defaults to the maker's site |

*Maker only* - leave this out of your own copy

| Name | What it does |
| --- | --- |
| `HELLO_COLLECT` | Set to `on` on the maker's own site only. It then stores the hellos that other copies send |

To hide the "Powered by Netlify" badge: **Project configuration** > **General** > **Powered by Netlify badge**.

## Step 4: First run on your phone

1. Open your Netlify address in your phone's browser.
2. A sign-in screen appears. Enter the passphrase you chose in `ACCESS_PIN`. You stay signed in for 30 days on that phone. The home screen app and Safari are separate, so each asks once.
3. Set up Face ID so you do not have to type it again: tap the **Settings** button at the top (the sliders icon), then **Add Face ID on this iPhone**. From then on, the sign-in screen offers **Unlock with Face ID**, and your passphrase is only a back-up.
4. Add it to your home screen: in Safari, tap the share button, then **Add to Home Screen**.

You should see the RecordScan page with a red record-shaped button. If you see a message about setting `ACCESS_PIN`, the variable is missing or you have not dropped the zip again since adding it.

## Using it

### Scanning

1. Tap the round camera button and photograph the label. While it waits for your first photo it gives a slow, soft pulse: a gentle glow and a thin ring that ripples out and fades together. It keeps still once you have a photo, and also if your phone is set to reduce motion. **Every new snap starts a new record**: it replaces the last photo and clears the fields, grades and results, so nothing from the previous record is left behind (your location is kept). To clear a snap without taking another, tap the small round cross on its picture. If you want to read several photos together as one record, such as a label and a barcode, choose them together from your photo library.
2. Check **Location**, just below the camera. It shows each location with how many records are in it, and remembers your last choice, so when you scan a crate at a time you set it once. For a place you have not used yet, choose **Add a new location**, type it, and tap **Add location**. If it looks like a typo of one you already have, it asks "Did you mean...?" before adding it.

   **Edit location**, a link under the picker, works on the location you have chosen. A location is only the name written on records, so:
   - **Rename** changes that name on every record that has it, sold ones included (where they lived). The picker and the Collection follow at once. A name that is empty, over 80 characters or the same as before is refused.
   - **Renaming into a place you already have** is a merge, so it asks first: the box says which place it would join and how many records are in it, and the button becomes **Merge into** that place. The spelling that already exists wins, so a crate is never written two ways. Changing only the capitals of a name is a plain rename.
   - **Delete this location** (below a divider line, two taps) takes the location off the records you still own and deletes no record: they stay in your collection with no location, and can be moved to a place again with **Move to** in the Collection. Sold records keep where they lived. Nothing is changed on Discogs by deleting.
   - **A location with no records yet** (one you just added, not yet used) can be renamed or deleted too, with nothing sent to the server.
   - **Live listings:** a record for sale on Discogs holds its location as the listing's private location. Renaming or deleting a location marks those records as needing **Update on Discogs**, and the message says how many.
3. Check what Claude read. Fix anything that is wrong, then tap **Search Discogs**. **Clear** sits under it and appears once there is anything to clear (typed text, a photo, matches or a picked record). One tap wipes the boxes, the matches and Check and log, keeps your location, and scrolls back up to the camera. If you have already chosen a grade, a flag, a note or a price on Check and log, the first tap only asks, and you tap again to clear.
4. Pick the right pressing from the matches. To compare, tap a match's picture to zoom in (see Zooming in to compare, below), then tap the rest of the row to pick it. If none is right, tap **None of these - log anyway** under the list. If Discogs found nothing, the page scrolls to a note and a **Log anyway** button. Either one logs the record with what is typed in, marked as not matched on Discogs. It only appears after a search, because it is rarely needed. The page then scrolls itself so **Check and log** sits at the top of the screen, with its heading in view. If you start scrolling yourself, it leaves you alone.
5. Choose the media condition and the sleeve condition, a plan and any condition flags. If you want to sell it, choose **As draft** or **Live** under **List on Discogs** (see Listing while you log, below). Then tap **Log record**. The sleeve has two extra choices, **Generic** and **No cover**.

### Barcodes

Most old records have no barcode, so the label is still the main way in. But if you have a barcode, the app uses it, because it is the most exact way to find a pressing.

- **Photograph it.** Take a photo of the barcode, a label photo, or both. The reader works out what each photo shows and, for a barcode, reads the number printed under the bars. Reading the digits from a photo seems to be more forgiving than a camera barcode scanner, but it is not guaranteed, so see the next point.
- **The digits are checked.** The last digit of a barcode is a check digit, which catches a digit that was read wrongly. A number that does not check out is not searched for. The app says so, and you can type the number yourself into the **Barcode** box.
- **Or type it.** The **Barcode** field sits under the catalogue number. Type the number (spaces and dashes are fine) and tap **Search Discogs**. A barcode alone is enough.
- **Barcode matches come first** in the list, tagged **Barcode match**, with a line saying how many matched. A barcode can match several pressings, because reissues often share one, so you still pick from a short list. If Discogs has no release with that barcode, the list comes from the label details instead, and the message says so.
- A 12-digit UPC and the same number as a 13-digit EAN are both tried.

### Zooming in to compare

Tap the picture on any match to open it full screen. Your own photos come first, then each match's picture, so you can flip between your label and the candidates to check the details.

- **Pinch** to zoom (up to five times), **drag** to move around when zoomed, and **double-tap** to zoom in on a spot or back out.
- **Swipe left or right** (or tap **Previous** and **Next**) to move between pictures. Swiping only works when you are not zoomed in, so dragging a zoomed picture never skips to the next one.
- **More pictures** loads the rest of that pressing's photos from Discogs (the back, the labels) and slots them in after it. It only asks Discogs when you tap it.
- **Use this one** picks that pressing and closes the viewer, so you can go straight from comparing to logging. It is hidden on your own photos.
- **Close** or the Esc key leaves the viewer.

### Listing while you log

For a record matched on Discogs, a **List on Discogs** choice sits just above the Log record button. It starts on **Not now**, and you choose each time:

- **As draft:** logs the record, then saves a private draft on Discogs. Nobody can buy it. Publish it later from the record (see Moving a listing between draft and live).
- **Live:** logs the record, then puts it on sale. The button asks you to tap twice first and shows the price.

Choosing either shows an **Asking price** box, pre-filled with the suggested price (or the lowest listing if there is no suggestion). Change it if you like. A line under it says what will go up, for example "Will go up at £126.75. Media VG+ / Sleeve VG+." The price you enter is also saved as the record's asking price.

It needs a media condition (Fair or Poor and Not graded cannot be listed from here) and a price. If either is missing, you are told before anything is logged, so a record is never left half-done. If the record logs but Discogs then refuses the listing, the message says "It is logged, but it could not be listed" and why, and you can list it from the record. A record logged without a Discogs match cannot be listed, so it does not show the choice.

Records that are not on Discogs can still be saved with **Log anyway**, which appears after a search (see above).

When **Add to Discogs** is ticked, the media and sleeve conditions you pick, and your flags and notes, are also written onto that copy in Discogs, in its **Media Condition**, **Sleeve Condition** and **Notes** fields. The plan and the location stay in RecordScan only. This happens when the record is added. If you change a condition, flag or note later in RecordScan, Discogs is not updated by itself. Use **Update condition and notes on Discogs** in the record sheet, or the bulk version under Select. A "Fair or Poor" grade has no single Discogs equivalent, so it is not written to either condition field, though your notes still are. If Discogs refuses either field, the record is still added, and the message tells you.

### Plan and condition flags

The **Plan** is one choice: Keep (the default) or Bulk lot. (Selling is no longer a plan: use **List on Discogs**, just above the Log record button.) Then tick any that apply under **Vinyl** (visual marks, warped, light surface noise, label damaged, writing on label) and **Sleeve** (sticker, no sleeve, ringwear, seam split, writing, cut-out, stain). Everything you choose is written at the start of the notes column, so you can filter for it in a spreadsheet later.

### No accidental doubles

Before you save, RecordScan checks your log and your Discogs collection.

- **Already in your log:** it shows where the record lives and blocks the save. Tap **Log another copy** only if you really have a second one.
- **In Discogs but not in your log:** it logs the record with its location and does not add it to Discogs a second time.

### Your log

The **Export** button at the top (the arrow pointing down) saves everything you have logged as a spreadsheet, including the genres and styles of each record. It opens in Numbers or Excel. On a phone it opens the share sheet, so you can choose Save to Files, Mail or AirDrop, and close it like any other. All the CSV buttons work this way. The **Undo** button next to it (the curved arrow) removes the most recent entry from the log. It does not remove the record from your Discogs collection, so delete that on Discogs yourself if needed.

### Collection tab

- The first time you open it, it loads your whole Discogs collection. A few thousand records takes about half a minute. It is then saved on your phone, so it opens instantly after that.
- **Four views, one switcher.** Under the search box is a switcher with **Locations**, **Styles**, **Genres** and **All**. The tab opens on Locations. Tap a group, like "Crate 1" or "Deep House", to see just those records. Each group shows how many records it holds. Locations also has **No location yet**, which lists records in your Discogs collection that you have not placed. **All** shows every record.
- **Finding your way back:** the switcher stays on screen, so tapping **Locations**, **Styles** or **Genres** takes you back to those groups, and **All** shows everything again. When you are looking at a filtered list, the filters in use appear as small tags you can tap to remove.
- **Search** is always at the top. Type an artist, title, label, catalogue number or style, and it switches to the matching list.
- **Rows** are compact by default, with a small cover and the key details, so more fit on screen. Beside **Sort by** are two small buttons: the three lines are compact, and the two blocks are comfortable, with the full detail. It remembers your choice.
- **Choosing from a list** (Location, Sort by, and the media and sleeve condition when you scan) opens the app's own list at the bottom of the screen instead of the phone's menu. Tap an option to choose it, or **Done** to close without changing anything.
- **A to Z jump:** sort by **Artist A to Z** or **Title A to Z** and a strip of letters appears at the top, with a letter heading before each group. Tap a letter to jump to it. More records load as you scroll, so there is no need to keep tapping to see more.
- Sort by recently added, artist, title, year, price when logged or location.
- Tap a record and a sheet slides up over the list with its prices (lowest listed, copies for sale, have and want, suggested price at VG+), where it lives in your log, and your copies. Everything you can change about a record is in that sheet, so the list behind it stays where it was. Tap **Done**, or the dimmed area, to close it. The Filters panel folds away when the sheet opens.
- **Filters:** open **Filters** to narrow the collection to records you own more than once, by location (where it lives in your log), and by price. Tick several locations to see records in any of them. Combining filters narrows it to records matching all of them. Location and price only match records you have logged.
- Each record in the list shows where it lives, its plan and its price when logged, like "Kallax C3 - Keep - £18". Sort by **Price when logged** or **Location** to walk the boxes in order.
- **Price when logged** is the suggested VG+ price, or the lowest listing, from the day you scanned the record. It is a snapshot and does not update by itself.
- **Duplicates:** records you own more than once show "2 copies" on their row. Tick **Only records I have more than once** in Filters to see just those, with the copies of each record kept together.
- **Genres and styles:** each record shows its Discogs styles (like Deep House or Boogie) under its label, and its genre and styles as tags in the record sheet. Tap a tag in the sheet to see only records with it. In **Filters**, tick genres and styles, and use **Find a style** to search the long list. Within one group, ticking several shows records with any of them. Across groups, a record has to match all. The search box also finds styles. The first time you open the Collection tab after an update, it loads again to fetch them.
- **Changing a location:** open a record and tap **Change** beside its location under "Where it lives". Pick from the locations you already use, with the number of records in each, and save. You cannot type a new one here, which keeps typos out. A new location is created when you log a record to it on the Scan tab. If you own two logged copies, each has its own location to change.
- **Records with no location yet:** a record that is in your Discogs collection but has never been scanned shows "Not in your RecordScan log yet" in its sheet, with an **Add location** button. Choose a location and it is added to your log. You can also set its plan.
- **Changing many records at once:** tap **Select**, beside the filter tags. It works from any view. If you are on a page of groups, it opens the full list first. Tick the records you want, or use **Select all** for everything in the list you are looking at. Then tap **Change** and choose a location, a plan, or both. Records already in your log are updated. Records that are not in your log yet are added to it when you choose a location. A good way to place a backlog: tap **Locations**, then **No location yet**, then **Select**, **Select all** and **Change**.
- When you choose **Add a new location** while changing records, it checks for a likely typo of one you already have, in the same way as the Scan tab.
- **The plan row:** under each copy's location there are three chips: **Keep**, **Bulk lot** and a third that depends on the copy.
  - **Sell** while the copy is not on Discogs. Tap it and the listing choices open right there: what it would go up at, its grades and private location, and **Save as draft** and **List live**. If it has no media condition (Fair or Poor and Not graded cannot be listed from here) or no price, it says what to set first. Tap Sell again to close it. If the app has not yet looked at what you have for sale, tapping Sell looks first, so nothing is listed twice.
  - **Live** or **Draft** once the copy has a listing. The chip then shows where the copy stands. Tap it for the price, the grades and the **Move to draft** or **Publish** button. Keep and Bulk lot are greyed out and locked while a copy has a listing, because a copy with a listing is not being kept or put in a lot. To end a listing, delete it on Discogs (ending one from the app is not built yet). Once the listing is gone and you refresh, the plan row comes back.
  - Keep and Bulk lot save straight away, and the other notes and flags stay as they are. If you own two logged copies, each has its own row and its own chip. A record you marked **List singly** in the past shows its Sell chip as chosen, until you pick Keep or Bulk lot.
- **Editing condition, flags, notes and asking price:** under each logged copy in the record sheet is a line showing its media and sleeve condition, asking price, flags and notes. Tap **Edit** to change any of them. Saving keeps the plan as it is.
- **Asking price** is your own selling price for that copy. It is stored in RecordScan, not on Discogs, and it comes first on the Sell tab and in the listing CSV. Leave it blank and the suggested VG+ price is used instead.
- **Update on Discogs:** the button in the record sheet writes the media condition, sleeve condition and notes in your log onto the Discogs copy in your collection, replacing what is there, and updates the live listing too if the record is for sale (see Updating Discogs from a record, below). Empty fields are left alone, and a "Fair or Poor" grade is not sent. Records you own twice are matched to their copies by when they were added.
- **Setting a price, or sending to Discogs, for many records:** tap **Select**, tick records, then **Change**. You can set the asking price to each record's suggested price, its lowest listing, a price you type, or clear it. The **Send condition and notes to Discogs** button below it asks you to tap twice, tells you roughly how long it will take, and works through the records at Discogs's pace. **Stop** pauses it. Closing the sheet also stops it.
- **Quick remove by swipe:** swipe any row to the left. A red **Remove?** button appears. Tap it and it changes to **Really remove?**. If it is your only copy, it also says **Only copy**. Tap again and that copy is removed from your Discogs collection. If you leave it for a few seconds, it goes back to **Remove?**. Swipe it back, or tap the row, to close it.
- **The log is updated too:** when a copy is removed by swipe, the matching RecordScan log entry is removed with it, and a note tells you which one. If you own more than one copy and the app cannot tell which log entry belongs to the copy you removed, it leaves the log alone and says so. Entries are matched by the time they were added.
- **Mark as sold, or remove, from the record sheet:** open a record. Under "Your copies", each copy has **Mark as sold** and **Remove**. Each takes two taps: the button asks again ("Really mark as sold?" or "Really remove?"). **Mark as sold** moves the copy to a **Sold** folder in your Discogs collection (made the first time, and found again by name after that) and marks it sold in your log, so it stays a record in your collection. **Remove** takes the copy out of Discogs for good and removes its log entry.
- **Sold records are ordinary records.** When a copy is marked sold it moves to a **Sold** folder in your Discogs collection (and Discogs still lists it, under that folder), so it stays in your collection here too. It is not locked: you can open it, find a digital copy, change its sale price, put it back in stock, or delete it.
  - **In the Collection list** it is drawn dimmed, with a corner in the colour of its order's stage (green once shipped) and a line: "Sold 3 Nov - £12.50" (or "Marked sold 2 Oct" if no sale details were found). It shows once, not twice. The header counts what you own and what is sold: "374 records, 12 sold".
  - **What counts:** a sold copy is not counted as a copy you own, and does not fill a crate's count. Discogs' own estimate card still covers every folder, sold ones included, because Discogs offers no way to leave a folder out. Sold records do count under their styles and genres, so browsing finds them, and search finds them (by name, label, style, or the word "sold").
  - **The digital tracker counts them.** "Digital: 5 of 40" and the **Digital copy** filter include sold records, so "sold, still need a digital copy" is a list you can work through.
  - **Tap one** and its sheet shows the prices, the styles, **Find a digital copy** (search links and videos) and the digital status, then a **Sold** panel: the sale (when, to whom, for how much), where it lived, when you logged it, the fee share, the tracking number, a note that it is in your Sold folder on Discogs, and a link to the order.
  - **Return to stock** puts it back. The copy moves from the Sold folder to the folder it came from on Discogs, the record goes back to the place it lived, and it is an ordinary record again, with **Mark as sold**, plan, grades and the rest. The sale is **kept on it as history**: the record's sheet shows "Earlier sales" ("Sold 3 Nov to digger for £12.50, returned 8 Nov."), and a copy that sells again keeps the earlier sale beside the new one (the last ten are kept). A returned record is not flagged as owing that sale again, so its green marker does not come back; a new sale of it is flagged as usual. If Discogs will not move the copy back, nothing else is changed. If the copy is back but the log could not be told, it says so, and tapping Return again finishes it.
  - **Edit price and location** (a link in the Sold panel) changes what it sold for and where it lived. The price box takes "£14", "14.50", "1,250.50" or "12,5". Emptying it clears the price. Letters with no number in them are refused, so a typo cannot wipe a price. A record with no sale details can be given a price this way (it then counts in the Sold totals, in the currency it was logged in). The location is picked from a list, with nothing to type: **Sold** first, then your locations, then wherever it is now if that is neither. The record notes the time it was changed ("Price or place changed by hand 8 Nov"), and `sold_edited` in the CSV holds it. The order, the date, the buyer and the fee share are left as they were.
  - **As graded** shows how it was graded when it was sold: the media and sleeve grades in full, any condition flags, and your notes, kept exactly as they were in case a buyer disputes the condition. They are also in `records.csv`.
  - **The Sold location.** When a record is marked sold (one at a time, or a whole order), its location becomes **Sold**, and where it lived is kept (shown on its sheet as "Lived in Outhouse, Crate 4", and as `sold_from` in the CSV). Returning it puts that back. In the Collection, **Locations** lists **Sold** as a place, with its count, like any crate, and in the filters it can be ticked like any location. Sold is not a place you can log a new record into: it is not in the Scan picker, and you cannot move a record you still own there. Renaming a location also updates where sold records say they lived.
  - **Select sold records.** The **Select** button ticks sold rows like any other. **Change** then opens a panel for the sold ones: a **Location** list, a **Sale price** choice (do not change, set to a price you type for all of them, or clear it), and **Apply**. Below that, **Return N records to stock** (two taps; each copy is moved back with a short pause, one at a time) and, below a divider and well clear, **Delete N records from my log** (two taps). Their grade and notes are never changed. If you have ticked records you own as well as sold ones, it asks which to change first. Select all counts the sold records too.
  - **Delete from my log** removes it for good, with two taps ("Tap again to delete it from your log"). For a copy that is on Discogs it first takes the copy out of your Discogs collection, then removes the log entry; if Discogs will not remove it, nothing is half deleted and the record stays. It also leaves the Sold view and the totals. Only a sold record can be deleted this way.
  - **Sold before the Sold folder existed:** records marked sold in earlier builds had their copy removed from Discogs. They are shown from their sale alone (no copy), keep their old location, and are not duplicated. **Return to stock** on one adds the record back to your Discogs collection (in your main folder) and refreshes the list.
  - Records marked sold before covers were saved have a grey square, and show whatever tags were logged with them.
- **Refresh from Discogs** picks up anything added to your collection elsewhere.
- **Download CSV**, beside Refresh at the bottom of the tab, exports your whole Discogs collection.
- At the top, Discogs gives a low, median and high estimate for the whole collection. The last figure is kept on your phone and refreshes when you open the tab. Discogs can be slow to work it out on a big collection, so tap **Try again** if it does not appear.

## Launch screen

When you open RecordScan from your Home Screen, it shows the icon's red-to-black gradient with the logo, then fades away once the app has loaded (never less than about 0.8 seconds, and it can never get stuck: it goes after six seconds regardless). It only appears in the installed app, not in a Safari tab, and there is no animation if your phone is set to reduce motion.

There are two parts, so it looks the same from the first moment:

- **The iOS launch image** is the very first screen your iPhone shows while the app starts. The app supplies one for each iPhone screen size (13 of them, in the `splash` folder), all matching the icon. iOS saves the launch image when you add the app to your Home Screen, so **to see it after an update, delete the Home Screen icon and add it again** (Share, then Add to Home Screen). Then turn alerts on again in Settings and sign in.
- **The in-app splash** takes over as soon as the page arrives and works on any phone, including ones without a launch image, with no need to re-add anything.

If you ever change the icon, the launch images need remaking to match (the roadmap notes how).

## Settings

Tap the **Settings** button at the top of the app (the sliders icon). This is where the app's controls live:

- **Sale alerts:** turn alerts on or off for this phone and send yourself a test. See Sale alerts below.
- **Appearance:** automatic (follows your phone), light or dark.
- **Backup:** download your whole log as a file, or restore from one.
- **Check my setup:** tests your Claude key and balance, your Discogs token, your passphrase and saving, and says which one needs fixing.
- **Version:** which build you are on, and whether a newer one exists.
- **Support:** buy the maker a coffee, or say hello (see Say hello, below).
- **Add Face ID** on the phone you are using, so you can unlock the app without typing the passphrase. You can add several phones. Each can be removed here.
- **Sign out** of this phone.
- **Sign out everywhere**, which ends every session on every phone. Face ID unlock is kept.

If your passphrase is short, Settings tells you so. Set a longer one in Netlify under `ACCESS_PIN`, then drop the zip again.
- **Search engines:** the site asks them not to list, copy or cache it (a noindex header, a robots tag and a robots.txt). Well-behaved crawlers follow this. The real protection is the sign-in: your records only load after you sign in, and nothing links to the site.

## Updating Discogs from a record

One button, **Update on Discogs**, in the record sheet sends your changes to both places on Discogs:

- **Your collection:** the grading and notes you saved on the copy.
- **Your live listing,** if the record is for sale: the asking price you set on the copy, and its grades if they differ from the listing.

How to use it:

1. Open **Settings** (the sliders icon) and tap **Sync listings** once. This copies a list of what you have for sale into RecordScan. Do it again after you list new records or sell some.
2. Open a record. If it is for sale, an **On Discogs** section shows the live price, grades and when it was listed.
3. On the copy, set the **Asking price** (and change the grades if you want) and tap **Save details**. The On Discogs section now says what will change, for example: *Update on Discogs will change: price £99.99 to £100.00 (+0%).*
4. Tap **Update on Discogs**. If it would change your live listing, the button first says **Tap again to confirm**. Tap again to send. If you change the asking price after the first tap, it asks again.
5. A message says what happened in each place. If one part fails, the other still goes, and the message says which.

**The button shows when something is waiting.** It is filled in (the accent colour) when there is something to send, with a line under it saying what, and a quiet outline when everything is up to date. These are the rules:

| What happened | The button |
| --- | --- |
| You saved a copy's grading, flags or notes | Filled in: "Changes waiting: grading and notes." Update writes the media grade, sleeve grade and notes onto your Discogs collection copy. |
| ...and that copy is not in your collection list yet (just logged, or added since the last refresh) | Still filled in. The line adds that it will check Discogs first, and tapping it refreshes the list, finds the copy and sends the changes. |
| ...and the copy is not in your Discogs collection at all | After it has looked, it says "This copy is not in your Discogs collection, so there is nothing to update there" and goes quiet. |
| The record is for sale, and you changed its flags or notes | Also filled in for the listing: "...plus the listing." Flags and notes are the listing's comments, which buyers read, so Update sends those too. |
| The record is for sale, and you moved the copy to another location (one at a time, or with Select) | Filled in for the listing. The location is the listing's private location, so Update sends that too. The Discogs collection copy has no location, so it is not touched. |
| The live listing's price or grades differ from your asking price and grades | Filled in: "...plus the listing." |
| You changed only the asking price | Filled in only if the record has a live listing whose price differs. The collection copy has no price, so with no listing there is nothing to send and it stays quiet. |
| You changed the plan (Keep, Bulk lot) or the digital status | Quiet. Neither is sent to Discogs. |
| You tap Update with the copy's editor still open | The editor is saved first, then what was saved is sent. If saving fails, nothing is sent. |
| The send worked | Quiet |
| The send failed or only partly worked | Stays filled in, so you can try again |

Update changes your live listing only after the second tap, and the app reads the listing back from Discogs and only says it worked if Discogs shows the change. The comments and location are always taken from your log, never typed into the request.

Which copies have changes waiting is remembered on this phone only, so a change saved on another device will not light it up here.

RecordScan changes only the price and grades on a listing. Everything else on it (comments, location, offers, weight) is sent back exactly as it was. It reads the listing back from Discogs and only says it worked if Discogs shows the new values. Your notes go to the collection only, never onto the public listing.

Good to know:

- A blank asking price changes nothing on the listing.
- Prices on the Discogs website and app can lag by a few minutes. Trust the message in RecordScan.
- A record that is not for sale shows no On Discogs section. If you have just listed it, sync again.
- A listing that has sold, expired or been deleted cannot be changed. The app tells you.
- If a record has two listings, or two logged copies and one listing, the app cannot tell which goes with which. Each listing then shows its own **Change price** button instead.
- **Refresh** (next to "Prices checked", under the stats) checks the Discogs market prices again. It does not change your listing.
- Your `DISCOGS_TOKEN` must belong to the seller account.
- Try it first on a low-value record and check the result on Discogs.

## Moving a listing between draft and live

Once a copy is on Discogs, the record keeps an **On Discogs** section with its price, grades and status. The button that changes it sits in the copy's plan row: its third chip reads **Live** or **Draft**, and tapping it opens:

- **Move to draft** on a live listing takes it off sale. Nobody can buy it, but it stays in your inventory.
- **Publish** on a draft puts it on sale.

(If one record has two listings that cannot be matched to your copies, each listing in the On Discogs section keeps its own status button.)

Both ask you to tap twice, because both change what buyers can see. The message afterwards says what happened. The change is read back from Discogs and only reported if Discogs shows it. If Discogs refuses (for example if your seller settings are incomplete), the reason appears under the listing and nothing changes.

You can still edit a listing in either state: set the asking price or grades on the copy, tap **Save details**, then **Update on Discogs**. If a record has two listings, each has its own button beside **Change price**.

## Selling

The **Sell** tab has three views, with a count on each:

- **Live:** what you have for sale on Discogs, dearest first, with a total. Each row shows the record, its grades, how long ago it was listed and its price. Tap a row to open the record, where you can change its price (see Updating Discogs from a record).
- **Drafts:** listings you have created but not published yet, in the same layout. Tap a draft to open the record, then tap **Publish** (see Moving a listing between draft and live, below).
- **Bulk lot:** the records whose plan is **Bulk lot**, to help you put a lot together. **Refresh prices** checks Discogs again for the pile you are looking at, four at a time, no faster than Discogs allows. **Stop** pauses it, and next time it starts with the oldest prices. **Download CSV** makes a plain list (artist, title, label, catalogue number, grades, location, estimated value). It is not a Discogs upload file. **Refresh every logged record** does the same refresh for your whole log. It tells you how long it will take and asks you to tap again before it starts. For a large log, this takes hours, so use it in stints.
- **Sold:** everything you have marked as sold, by month, with what each sold for and to whom (see The Sold view, in Sale alerts below).

**Sync** (or **Check**, the first time) copies your Discogs inventory into RecordScan, including drafts. Do it after you list or sell something outside the app. The note under the list says when it last synced.

If you have older records marked **List singly** that are not on Discogs yet, a line says how many and offers **List on Discogs**. New records no longer get that plan, so this line fades away as you list them. See Listing on Discogs from the app, below.

In **Collection**, a record that is for sale gets a small coloured triangle in the top right corner of its row. A grey triangle means it only has a draft.

Prices you see in the log, the Sell list and the Collection filters are a snapshot from when you last refreshed them, so refresh before you sell.

## Listing on Discogs from the app

You can list records without the CSV. Each listing is built from your log with the same details the CSV carries: the price (your asking price, else the suggested VG+ price, else the lowest listing), the media and sleeve grades, your flags and notes as the comments, and your storage location as the private location. Each one also gets a reference so RecordScan knows which copy it is.

**You choose each time:**

- **Draft:** created but private. Nobody can buy it. Check it on Discogs, then tap **Publish** on the record in RecordScan (or publish it on Discogs).
- **Live:** for sale straight away. The app asks you to tap twice and says the price or the number of records first.

**One record:** open it in Collection and tap the **Sell** chip in the copy's plan row (see The plan row, above). It shows what would go up, with **Save as draft** and **List live**.

**Older records marked List singly:** on the **Sell** tab, when some are waiting, tap **List on Discogs**. The app first checks what you already have for sale, so nothing is listed twice. It then says how many records it will list and what they are worth, and what it skipped (already listed, no condition, no price). Choose **Create drafts** or **List live**. It lists the most valuable first, about 25 a minute, which is as fast as Discogs allows. Keep the app open while it runs. **Stop** finishes the record in hand and stops. If Discogs asks it to slow down, it waits and tries that record again.

Good to know:

- It never lists the same copy twice. If a listing fails in a way that leaves you unsure (for example the connection drops), go to **Settings**, tap **Sync listings**, and check before trying again.
- **Sync listings** now covers your drafts as well as what is for sale.
- Fair or Poor and Not graded cannot be listed from here, because Discogs lists Fair and Poor separately and the app cannot tell which you mean. Set a grade first.
- A draft shows as "Draft, not public" in the On Discogs section. Changing its price and grades from the record works the same as for a live listing.
- Your `DISCOGS_TOKEN` must belong to the seller account, and your Discogs seller settings (payment and shipping) must be set up.
- Try it first with one low-value record as a draft and look at it on Discogs.
- The CSV upload file for List singly has gone, because listing from the app replaces it.

## If something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| "That passphrase is not right" | The passphrase does not match | Check `ACCESS_PIN` in Netlify has no extra spaces, and that you dropped the zip again after changing it |
| "Too many wrong attempts" | Five wrong passphrases from the same place lock it out for 15 minutes | Wait, or sign in with Face ID, which is not affected |
| "Face ID was cancelled" or Face ID does not work | You dismissed the prompt, or the passkey is missing from this device, for example after a restore without iCloud Keychain | Try again, or use your passphrase and set Face ID up again under **Settings** |
| Asks you to sign in every time you open the app | The phone is clearing the app's saved data | Sign in with Face ID. If it keeps happening, tell whoever sent you the app |
| Asks you to sign in after you changed `ACCESS_PIN` | Changing the passphrase signs every phone out on purpose | Sign in with the new passphrase, or Face ID. Every phone needs to once |
| "Set ACCESS_PIN in your Netlify environment variables" | The variable is missing, or not picked up yet | Add `ACCESS_PIN`, then drop the zip onto the Deploys page again |
| "Claude could not read the photo (401)" | The Anthropic key is wrong or missing | Create a new key, paste it into `ANTHROPIC_API_KEY`, drop the zip again |
| "Your Claude balance is empty" | No credit on the Anthropic account | Add credit under Billing at platform.claude.com/settings/billing |
| "Discogs search failed (401)" | The Discogs token is wrong | Generate a new token, paste it into `DISCOGS_TOKEN`, drop the zip again. Use the personal access token, not the key or secret |
| "That took too long" | Netlify gives each step about 10 seconds | Retake the photo closer. If you set `CLAUDE_MODEL` to `claude-sonnet-5-5`, remove it so the faster default is used |
| Blank page or "Page not found" | The files were dropped inside an extra folder | Drop the zip itself, or the unzipped folder that contains `netlify.toml` and `public` directly |
| "Server error" mentioning a missing package | Netlify did not install what the app needs | Drop the zip again and wait for it to finish. If it persists, tell whoever sent you the app |
| Collection stuck loading | Discogs asks apps to slow down | Wait a minute, then tap **Refresh from Discogs** |
| Old icon on the home screen | iPhones keep the first icon they saw | Delete the shortcut and add it again |
| Any other "Server error" message | Something unexpected | Note the exact message and check the Netlify **Logs** for the project |

After changing any environment variable, always drop the zip again so the app picks it up.

## Sale alerts

RecordScan can tell you when a record sells on Discogs.

- **The badge:** open the **Sell** tab and the **Sales** card lists your latest Discogs orders. A number on the Sell tab (and on the app icon, if your phone allows it) counts the ones you have not looked at. Tap **Mark seen** to clear it. **Check now** asks Discogs straight away. This works as soon as you deploy. A line under the list says whether alerts are on.
- **Alerts on your phone:** a message arrives for each new sale, even when the app is closed. This needs a ten-minute timer (below) and the app on your Home Screen.
- **What the alert says.** One record: "Sold: Adeva - In & Out Of My Life" with the price and the buyer. Several records in one order: "7 records sold to digger", then the first five by name, how many more, and the total. Several orders at once: one alert with a line for each. In the app, the Sales card shows the orders still to deal with (an order that has shipped is finished, so it leaves the card, and is not counted in the Sell tab badge; if none are waiting it says "Nothing waiting to ship."), five at most, each like this: the buyer's name in bold first; under it a coloured dot with the status ("In Progress") and how long ago; a round badge at the top right with the number of records; then every record, one per row, with where it lives in your log (or "Not in your log"); then the price, which links to the order on Discogs. The dot is blue for a new order, amber while it is in progress, green once it has shipped, and grey if it was cancelled.
- **The sold marker, coloured by stage.** When Discogs says a record has sold, and your log still has it as yours, it is marked until you mark it sold here. The colour is the stage of its order, taken from Discogs' own order status:
  - **Blue, "Sold":** a new order (including waiting for payment, payment received, or the buyer has been in touch). Nothing has been done yet.
  - **Amber, "In progress":** Discogs' status is In Progress.
  - **Green, "Shipped":** the order has shipped.
  - **No marker at all** for a cancelled order, a refunded one, or one merged into another (its items are counted in the order they were merged into, never twice).
  - The stage updates by itself: the app refreshes every order's status each time it checks Discogs (at least every ten minutes with the timer, and whenever you open the app). When a stage changes, the Collection and Sell lists are drawn again, so a record that says "In progress" turns to "Shipped" as soon as the order ships. Records already marked sold follow their order the same way.
  - In the **Collection** list the row gets the coloured corner, and the stage in words at the right of its location line. In the **Sell** tab's **Live** list the same, at the right of the price. This matters when the list has not been synced since the sale: Discogs has already taken the listing down, but the app still shows it as live until you tap **Sync**. A record Discogs says has sold, whose listing the app still has, is shown with its stage rather than as live. Every row in that list also shows where the record lives, on its own line under the title.
  - In the record sheet the third chip of the plan row says **Sold**, **In progress** or **Shipped** in the same colour, with Keep and Bulk lot locked, and a line says who bought it, when, and what stage the order is at. Use **Mark as sold** on the copy once it is on its way. That moves the copy to your Sold folder, and takes it out of the colour.
  - On the **Sales card** the dot beside each order's status uses the same blue, amber and green (grey for a cancelled order).
  - A shipped order leaves the Sales card, and with it the **Mark N records as sold** button. Records of it that are still marked can be marked sold one at a time from their record sheet.
  - A record you have already marked sold keeps the colour of its order's stage until the order ships: in the Collection list its corner is blue or amber and it says "Sold 3 Nov - £12.50 - In progress", and in the Sold view an open order shows Discogs' status after the buyer's name. Once shipped, or if the app no longer holds the order, it is green.
  - It matches by Discogs release, only for orders placed after you logged the record, and never marks more copies than you own. If you own two copies and one sells, one is marked (the one without a listing). A cancelled order does not count.
  - It appears on its own within a minute of the sale being seen, with no need to reopen anything.
- **Postal tracking.** Under each live order on the Sales card (not a cancelled, refunded or merged one) there is **Add tracking number**. It opens a box with the cursor in it, **Scan label**, **Save** and **Cancel**.
  - **Typing:** it tidies what you type (upper case, spaces gone) and keeps dashes, so a number written as AB12-CD34-EF56-GH78 stays as printed. A Royal Mail style number (two letters, nine digits, then GB, such as AB123456789GB) is kept without separators and checked at once. The check catches nearly every digit entered or read wrongly (about 98 in 100), but not all, so always glance at it against the label. Any other kind of number cannot be checked, so the box says how many characters it has ("16 characters."), which shows a dropped one.
  - **Scan label:** the camera opens, and the photo is sent to be read. It is not assumed to be a Royal Mail label: the reader looks for the number beside the word Tracking (or Track), or in the text under the barcode, expects 16 letters and digits in groups separated by dashes, copies it as printed with the dashes, and ignores every other number on the label (order numbers, references, postcodes, weights, dates). The number it reads goes into the box for you to check, and is never saved on its own, with a note saying how many characters it read. If it was read as a Royal Mail style number that does not check out, it is put in the box with a warning so you can correct it. If nothing could be read it says so, and what you had typed stays.
  - **Save:** a Royal Mail number that does not check out is not saved on the first tap. The button changes to **Save as it is**, in case the number really is unusual. A number is 8 to 30 letters and digits.
  - **Once saved,** the order shows **Tracking** and the number, with **Track**, **Copy** and **Change**. Track opens Royal Mail's tracking page for the number exactly as printed (the labels are Royal Mail Tracked 48, so every number gets that link). It has not been confirmed that Royal Mail's page accepts a dashed number through that link, so try it once on a real parcel. Empty the box and Save to clear it. The Track link has not been tried against Royal Mail's site from here, so try it once and tell me if it does not open the right page.
  - **It stays with the sale.** The number is copied onto the records of that order that are marked sold (now or later, and by **Fill in sale details**), shows in their record sheet's **Sold** panel, and is in `records.csv` as `sold_track`.
  - **Nothing is sent to Discogs.** The number is kept in RecordScan only. You still mark the order shipped, and tell the buyer, on Discogs. Doing that from the app is on the roadmap.
  - A refresh in the background will not redraw the card while you are typing in the box.
  - The tracking line and box sit above a divider line, with a clear gap between them and **Mark N records as sold**, so a tap on one is never a tap on the other.
- **Marking a whole order sold.** Under an order on the Sales card, a button reads **Mark 7 records as sold** (the number is how many of its records are marked, in any of the three stages, meaning in your log and not yet marked sold). Tap it once and the card spells out what it will do: move those copies to your Sold folder on Discogs and mark them sold in your log. Tap again to do it.
  - It works one record at a time with a short pause after each Discogs call, shows "Marking 3 of 7..." with a **Stop** button, and then says how many were done.
  - It is the same thing as **Mark as sold** on a single record, for each one. A record that is not in your log is left alone, and the card says how many. A record that is in your log but not in your collection list is marked sold in the log only. If you own two copies and it cannot tell which Discogs copy is which, nothing is moved on Discogs for that one.
  - If one fails, the rest carry on and the failure is reported. If Discogs asks it to slow down, it stops and tells you to wait a minute and tap again. If a copy is moved to the Sold folder but the log cannot be updated, it is reported as not done and stays green, so you can run it again.
  - The button is not shown for a cancelled order.
- **The sale is recorded on each record.** When a record is marked sold, the app copies its sale onto it: the **order id** (the sale id, which links to the order on Discogs), the **date it sold** (the order date), **what it sold for**, the **buyer**, and its **share of the order's Discogs fee** (the order's fee shared out by price). The day you tapped Mark as sold is kept separately. This works the same from the Sales card button and from Mark as sold on a single record: the app finds the order itself, choosing the oldest order that has that record, was placed after you logged it, and has not already been claimed by another sold record. Two copies of one record in one order each take their own item and price. Prices do not include postage.
- **The Sold view.** In the Sell tab, the fourth segment, **Sold**, lists everything marked as sold, newest first, under a heading for each month with that month's count, total and total after fees. At the top is the overall count and total. Each record shows where it lived, when it sold and to whom, the price, and the order (a link to Discogs). The card on the Sales card says **Marked sold** against records already done.
  - A record marked sold before sales were recorded, or with no matching order at the time, says "No sale details". **Fill in sale details** tries again for all of them, and only matches an order that was placed after you logged the record and no later than the day you marked it sold. Records Discogs has no order for stay as they are.
  - Totals are added up per currency and never mixed. "After fees" only subtracts fees the app actually has.
  - **Download CSV** of all records (`records.csv`) includes the new columns: `sold_order`, `sold_date`, `sold_price`, `sold_currency`, `sold_buyer` and `sold_fee`, next to `sold_at`.

### Set up the ten-minute timer

Netlify cannot run its own timers on a drag-and-drop site, so a free outside service visits a private address on your app every ten minutes.

1. In Netlify, add an environment variable `CRON_KEY` set to a long random string (30 or more letters and numbers, no symbols). A password generator is fine. Then redeploy so it takes effect: Deploys, then Trigger deploy (or drop the zip again).
2. Create a free account at a timer service such as cron-job.org and add a job:
   - **Address:** `https://YOUR-SITE.netlify.app/api/cron/sales?key=YOUR-CRON-KEY`
   - **Every:** 10 minutes
   - **Method:** GET
3. Run the job once. The Sell tab should then say when Discogs was last checked.

The address only starts a check for new sales. It cannot show your orders, log or collection. It refuses anything without the right key, and never checks Discogs more than once a minute. If the key leaks, change `CRON_KEY`, redeploy, and update the cron-job.org address and the Gmail script `KEY` to match. A **401** from the timer means the key in its address does not match `CRON_KEY`.

### Turn on alerts

1. On an iPhone, add RecordScan to your Home Screen first (Share, then **Add to Home Screen**) and open it from there. iPhones only allow alerts for apps added this way.
2. Tap **Settings** (the sliders icon at the top), then **Turn on alerts**, and allow notifications.
3. Tap **Send a test**. A message should arrive within a few seconds.

Good to know:

- Your `DISCOGS_TOKEN` must belong to the seller account, or Discogs will not list your orders.
- The first check only notes the orders already there, so you are not flooded with old sales.
- **"Send a test" now checks the whole chain, and says where it stopped.** It names every device registered for alerts (iPhone, iPad and so on), marks which one you are holding, and says what Apple answered for each. If Apple accepted it, the app then waits up to 8 seconds to see whether the alert actually reached *this* device, and tells you:
  - *"It reached this iPhone at 00:50"*: the phone received it, so if you saw no banner the phone is holding it back. Check Settings, Notifications, RecordScan (Allow Notifications and Banners on) and that no **Focus** or Do Not Disturb is on. A Focus delivers alerts silently: no banner and no sound, but they wait in Notification Center. To let RecordScan through, go to Settings, Focus, pick the Focus, Apps, and add RecordScan.
  - *"It did not reach this iPhone within 8 seconds"*: Apple took it but the phone never received it. Turn alerts off and on so this device registers again.
  - *"This iPad is not registered for alerts on the server"*: this device's registration was lost. Turn alerts off and on.
  The result stays on screen with the time, and the section also shows when an alert last reached this device.
- **Each alert has its own label**, so a new alert can never quietly replace one still on the screen. Tests are sent with a two-minute life, so an old one does not turn up later.
- **If Apple refuses** the message, the report says why, for example the sender details (check the `VAPID_SUBJECT` setting is your email written as `mailto:you@example.com`), or that the registration has expired, or that the push service is down or asked us to slow down.
- After re-adding the Home Screen icon, alerts are off in the new copy. Open Settings, tap **Turn on alerts**, then **Send a test**.
- Alerts are per phone. Turn them on in the app on each phone you want them on.

## Selling on Vinted too

Open a record in Collection and tap **Vinted**, next to **Update on Discogs**. It copies a ready-to-paste title and description for that copy to your clipboard: artist, title, format and year, label and catalogue number, both grades, your flags in plain English (for example "Writing on the label") and your own notes. The message that appears tells you the price to type in. If the record has several copies, it describes the first.

You then open the Vinted app, add your own photos and post it yourself. RecordScan does not post to Vinted for you: Vinted's only listing API is for approved Pro sellers, and its terms do not allow bots or other apps to post on your behalf. It also does not use Discogs images. Those are restricted to use alongside Discogs, and photos of your actual copy sell used records better anyway.

If a record is for sale on both sites, take it down on the other one as soon as it sells.

## Order details and status

Open an order on the Sales tab and tap **Order details and status**. The app asks Discogs for the full order and shows the postal address, the buyer's notes, each record's condition, the postage method and cost, Discogs' fee and the total. Discogs has no email field on an order, but the buyer's address text can carry one (for example a PayPal address), so the app picks it out and shows it on its own with a **Copy email** button. If Discogs sent none, no email row appears. **Copy address** and **Copy all** put the details on the clipboard, and **View on Discogs** opens the order on the Discogs website. The address is read live each time and is never saved in your app's storage.

The same panel has **Mark in progress** and **Mark shipped** buttons, each with a second tap to confirm. The app reads the steps Discogs allows for that order (its `next_status` list) and only offers In Progress and Shipped when they are on it. The Discogs API lists In Progress as settable but does not list Shipped, so whether Shipped appears depends on Discogs. If it is missing, the panel says so and the order can be changed on Discogs. Discogs sends the buyer a "Seller changed status" notice for every change, and the order's status in the Sales list updates at once.

## Royal Mail Click & Drop file

On the Sales tab, **Add N to Click & Drop** covers every order still to post, and **Order details and status** has an **Add to Click & Drop** button for one. **Choose orders** puts a tick box on each order so you can post just some of them. Orders you have already posted from this device start unticked.

What Post makes depends on the choice in Settings, under **Posting**. It is saved on that device.

- **Click & Drop** saves the file Royal Mail Click & Drop imports, and a PDF with a packing list for each order. The file has these columns, in this order: Order reference (the Discogs order number), First Name, Last Name, Address Line 1, 2 and 3, City, County, Postcode, Country and Email.
- **Click & Drop direct** (optional, see below) sends the orders straight into Click & Drop, and saves a PDF with a packing list for each order. There is no file to import.
- **Label printer** makes one PDF with, for each order, an address label on its own sheet and then its packing list. Everything prints on A4: the label fills the top half of the sheet, which is A5, and one straight guillotine cut across the middle at the marks frees it, and the packing list is a full A4 page. No carrier account is needed.

Files are named so they match. One order: every file starts with its order number, like `249574-C-4-packing-list.pdf` and `249574-C-4-click-and-drop.csv`. A batch: every file starts with the same date and time, like `2026-12-08-0002-click-and-drop.csv` and `2026-12-08-0002-packing-lists.pdf`.

The order number is printed on both the address label and the packing list. The packing list shows the records with their condition, the postage and the total, and a Where column with the location each record is stored in, in storage order, so you can pick from it. The total is the records plus postage, which is what the buyer paid (Discogs reports its own total without the postage, so the app adds it). It finds the location in your log by Discogs release, and shows a dash where a record is not in the log. In Settings, type your name or shop and return address, which go on the label and the packing list. The files open in the phone's share sheet: tap Print to send the PDF to an AirPrint printer, or Save to Files to keep it. Nothing is stored: the details are read from Discogs each time.

In Click & Drop (the message after Post links straight to it), go to Orders, then Import, upload the file, and match each column once. Click & Drop remembers the match as long as the columns stay in the same order, so later files import straight away. Pick the service and package size in Click & Drop, because the file does not set them.

The app reads each address live from Discogs and splits it into those columns: the first line is the name, the last is the country, and the line holding the postcode gives the town, county and postcode. Names and streets that arrive all in lower case or all in capitals are tidied to normal capitals. It never saves the address.

Some addresses are not safe to split without a look: no postcode, a non-UK address, a very short address, or a name with characters Royal Mail may not accept. The app lists those orders under the button, so check them before you buy labels. Up to 25 orders go in one file.

### Click & Drop direct (optional)

This skips the file. Post creates the orders in your Click & Drop account for you. It sends the buyer's name, address and email, the order date, the totals and any buyer notes. It does not choose a service, weight or package size, so you still do that in Click & Drop and buy the postage there, as with the file.

To switch it on:

1. In Click & Drop, open Settings, then Integrations, and add a **Click & Drop API** integration. Pick your trading name. Leave **Use shipping rules** off unless you want your rules applied automatically.
2. Save it, then copy the key it shows you. Treat it like a password.
3. In Netlify, open your site, then Site configuration, then Environment variables, and add one called `CLICKDROP_API_KEY` with the key as its value. Deploy again.
4. In the app, open Settings, find **Posting** and choose **C&D direct**. The choice only appears once the key is in place.

An order you have already sent is not sent twice in a batch. The message after Add to Click & Drop lists any it skipped, each with a **Send again** link. Use it if you deleted the order in Click & Drop and want it back. **Post this order** on a single order sends it again too. Orders Click & Drop will not take, such as an address it rejects or a country the app does not recognise, are listed after Post so you can fix them. The packing lists are made either way. Royal Mail can only return labels through this connection for business (OBA) accounts, so with a pay-as-you-go account you buy the postage in Click & Drop.

## Checking Click & Drop from an order

If you use **C&D direct**, open an order, tap **Order details and status** and then **Check Click & Drop**. It asks Click & Drop whether the order is waiting for postage, bought, or shipped, and if a tracking number has appeared it saves it on the order for you. Nothing is sent to the buyer: tracking is kept in your app. Royal Mail only lets business (OBA) accounts download labels, but this lookup has no such limit. It has not been tried on every account type, so if it finds nothing, the order card still has **Add tracking number**. Click & Drop allows 5 calls a second, which is far more than the app uses.

**Despatch is automatic.** With `CLICKDROP_API_KEY` set, every sales check (the ten-minute timer, or opening the app) asks Click & Drop about orders you sent there. Once Click & Drop shows one as despatched, RecordScan keeps its tracking number, sets the order to Shipped on Discogs (Discogs emails the buyer as usual), and marks its records sold. No other message goes to the buyer.

To check every order still to ship in one go, tap **Check Click & Drop** at the top of the Sales tab, next to **Add N to Click & Drop**. It reports how many have postage bought, how many are shipped, how many are still waiting for you to buy postage, and which are not in Click & Drop, and it saves any tracking numbers it finds.

## Royal Mail QR code on an order

Royal Mail does not let apps fetch the QR code for a pay-as-you-go account, so RecordScan gives you a place to keep it. Buy the postage in Click & Drop, take a screenshot of the QR code, then on the Sales tab open **Order details and status** and tap **Add screenshot** under **Postage QR code**. Pick the screenshot, then drag the corners on the full-screen crop to frame just the QR code (or tap **Whole picture**) and tap **Save**. The app stamps the order number above it in large type, with the Click & Drop number too when it knows it, so you can match it to the parcel. It shows on that order from then on, so you can hold up the phone at the counter. **Replace screenshot** swaps it and **Remove** deletes it.

The picture is kept privately in your app with no public link, and it clears itself 14 days after you save it, since a postage QR is no use once the parcel is posted.

## Wants (your Discogs wantlist)

RecordScan works with the wantlist you already keep on Discogs. It does not keep a second one.

**Wants is a location.** It sits at the top of the Location picker, always there, and you cannot rename or delete it. Scan or search a record you do not own, choose **Wants**, and the button becomes **Add to wants**. One tap puts it on your Discogs wantlist and keeps a copy under Wants in your log. The condition, notes and listing boxes disappear, because they do not apply to a record you do not own yet.

- Records under Wants are not counted as yours. They stay out of the log total, your stock and anything to do with selling.
- **Already logged somewhere?** Open the record, tap its location and choose **Wants** under Move to. Your copy stays where it is, and a separate Wants entry is added and goes on your Discogs wantlist, for wanting another copy. Moving a Wants entry to a real location means you bought it, and it comes off the wantlist.
- **Take it off the wants:** open the record. The Wants entry has its own **Remove from wants** button. It removes only that entry and the wantlist item, never your copies or their log entries. Removing or selling a copy leaves the Wants entry alone.
- **Bought it?** Scan it and log it to a real location as normal. RecordScan takes it off your Discogs wantlist and out of Wants for you, and says so.
- When you open a release, a line under the details says **On your wants** if that exact pressing is on your list, with a **Remove from wants** button. If a different pressing of the same album is on your list, it says **You want another pressing of this** and names it.
- **Wants mirrors Discogs.** Whatever is on your Discogs wantlist appears under Wants here, whoever added it, so you can browse Discogs and add records there. Anything you remove on Discogs drops out of Wants here. RecordScan checks when you open the app (at most every five minutes), and the **Sync wants with Discogs** button under the Location picker does it on demand.
- **Browse them:** in the Collection tab, open Locations and tap **Wants**. Tap a record to open it, with **Remove from wants** and the move-to-a-shelf button for when you buy it.
- It uses your normal Discogs token. Notes and ratings are not set here; add them on Discogs if you want them.

## Royal Mail QR codes by email (optional)

**This is Gmail only.** The script runs in a Google account and reads Gmail, so it cannot work with Outlook, iCloud, Yahoo or other mail. If you use anything else, add the QR screenshot yourself (the section above), which works for everyone.

Instead of adding the QR screenshot yourself, a small Gmail script can do it. Royal Mail emails you a "Click & Drop - Payment confirmation" when you buy postage. The script finds that email, picks out the order number and the QR code, and sends them to the matching order, with the service, the cost and the post-by date. Nothing is forwarded to anyone else: the script runs in your own Google account.

Removed a QR by mistake, or it looks wrong? Open the order and tap **Reload QR**. The script looks through the last 60 days of Royal Mail emails for that order and puts the QR back. This works on posted orders too, so you can look at an old QR. (Redeploy the script as a new version after updating it, or the button will not find anything.)

1. In Netlify, make sure `CRON_KEY` is set (the same one the ten-minute timer uses). The script uses it as its password.
2. Go to script.google.com and make a new project. Paste in the contents of `docs/gmail-qr.gs` from the repo.
3. Change `SITE` to your RecordScan address and `KEY` to your `CRON_KEY`.
4. Run **setup** once and approve the Gmail permission. It then checks for new emails every hour as a safety net.
5. So the app can ask for a check the moment you open it, choose **Deploy**, then **New deployment**, pick **Web app**, set **Execute as** to *Me* and **Who has access** to *Anyone*, and deploy. Copy the web app address it gives you and add it in Netlify as `GMAIL_SCRIPT_URL`, then deploy again. The address is useless without your key, which the app sends for you.

It matches the email to the order by the Click & Drop number, so it works best with **C&D direct**. If you post by file, it falls back to matching the postcode in the email. The QR clears itself after 14 days, like one you add yourself, and a processed email gets a label, "RecordScan QR done", so it is never sent twice.

## Condition photos in order messages

On the Sales screen, the message box has a **Condition photo** button. It shrinks the photo, saves it on your own site under a long random address, and adds that link to your message. Discogs messages cannot carry attachments, so a link is the way. On the Discogs website the link is tappable. In the Discogs phone app it shows as plain text, so the first photo in a message adds a short line asking app users to copy and paste it into their browser. Link markup such as `[url=...]` is not used: the website turns it into a neat link, but the app shows the raw brackets.

The link is shortened by the free **is.gd** service so it reads like `is.gd/condition_image_fish_482` and does not show your site's address. is.gd is sent the photo's web address to make this, and nothing else. If is.gd is down, the app uses the full link instead. To turn shortening off, add an environment variable `PHOTO_SHORTEN` with the value `off` in Netlify.

Anyone who has the link can open the photo, and nobody else can find it. Photos are deleted after 60 days, and the site keeps at most 300 at a time. After that, the link shows a cheeky "that photo is long gone" page instead of an error.

## Say hello (optional)

Settings has a **Say hello to Dom** button. It is off unless you tap yes. If you count yourself in, your copy sends the maker, about once a day:

- a random ID (not linked to your name or your Netlify address)
- the app version (the build number)
- how many labels this copy has scanned (a number only, never what was scanned). Scans from before the counter existed are estimated from the number of records you have saved
- your time zone, for example Europe/London
- your email, only if you chose to add one, and only used to tell you about updates and fixes

It never sends your records, your keys, your passphrase or anything from your Discogs account. Tap **Stop sending** in the same place at any time and your entry is deleted. The code that does this is in `api.mjs` (search for `hello`), so you can check it yourself.

## Automatic updates for copies

If you made your copy with the Deploy button, a small workflow (`.github/workflows/update.yml`) checks the original once a day. When the original has a newer build, it copies the app files into your repo and Netlify redeploys. It only replaces the app files. Your keys and records live in Netlify and are not touched. To turn it off, add a repository variable called `AUTO_UPDATE` set to `off` (Settings, Secrets and variables, Actions, Variables), or disable the workflow in the Actions tab.

## Version checks

The app tells you in two cases. If the page on your phone is older than your server (a home-screen app can stay open for days), a bar says "A new version is ready" with a Reload button. If the original on GitHub has a newer build than your copy, the bar says so and links to it, and Settings shows the same under Version. The server reads `public/version.json` from the original repository, at most every six hours. To point it at another repository, set the `UPDATE_REPO` environment variable (for example `yourname/yourrepo`). If you publish your own changes, keep `version.json` in step with the build number.

## Updating to a newer version

If you are sent a new zip:

1. Open your project in Netlify and go to **Deploys**.
2. Drag the new zip onto the page.

Your keys, passphrase and log are not affected.

## Cost and keeping it safe

- **Netlify:** the free plan is enough.
- **Anthropic:** you pay for each photo that is read. Check your usage in the console from time to time, and keep the monthly spend limit you set.
- **Your keys never appear in the web page.** They live in Netlify and are only used by the app's server side.
- **Keep the passphrase private.** Anyone with your address and your passphrase can use your Claude credit, change your Discogs collection and see your log. Use a long one. Face ID means you will rarely type it.
- **How sign-in is protected:** you get a signed session that the page itself cannot read, valid for 30 days. Five wrong passphrases from one place lock it out for 15 minutes, and every wrong guess is slowed down. Requests from other websites are refused. Face ID uses a passkey, so there is no secret to type, copy or steal.
- **If you lose a phone:** from another phone or computer, open **Settings** and tap **Sign out everywhere**, then remove that phone's Face ID. If you cannot sign in anywhere, change `ACCESS_PIN` in Netlify and drop the zip again. That signs every phone out. A lost phone cannot use Face ID without your face or passcode.
- **Never paste a key into a message or share it.** If a key leaks, delete it in its console and create a new one.

## Sales card: accordions and Past orders (build 46)

Each order in the Sales card is a row (buyer, status dot, record count, price). Tap it to open the records, tracking, the Discogs order link and the Mark as sold button. Only orders still to deal with are listed. Shipped, cancelled, refunded and merged orders sit behind a "Past orders (N)" button, closed by default; each is its own row showing records, tracking number and the Discogs order link. Past orders come from the 30 most recent orders the server returns.

## Buyer messages (build 47)

Open an order in the Sales card and tap Messages to read the thread with the buyer and reply. The app reads and writes the thread through Discogs (`/marketplace/orders/{id}/messages`). Three one-tap buttons (Thanks, Packed, Sent) fill the box with a ready sentence for you to edit. The camera button adds a condition photo as a link (see Condition photos in order messages, below). An order whose Discogs activity time moves gets a dot on its message icon, and counts towards the Sell badge; the scheduled check also sends a phone alert with the buyer's latest message. Opening the thread clears the marker.

## Licence

RecordScan is copyrighted software by Dom Moir. All rights reserved. It is not open source. You can read the code, run your own copy and use it for your own records. You cannot sell it, resell it, offer it to others as a service, or remove the copyright notices. The full terms are in the LICENSE file.
