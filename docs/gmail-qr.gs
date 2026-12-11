// RecordScan: add Royal Mail QR codes to orders automatically.
// Paste this into a new Google Apps Script project (script.google.com), fill in the two settings below,
// run setup() once and approve the permissions. It checks Gmail every hour for the Royal Mail
// "Click & Drop - Payment confirmation" email and sends the QR code to the matching order.
// Deploy it as a web app too (see the manual) so RecordScan can ask it to check when the app opens.
var SITE = "https://YOUR-SITE.netlify.app";   // your RecordScan address, no slash at the end
var KEY = "YOUR CRON_KEY";                     // the same CRON_KEY value you set in Netlify
var LABEL = "RecordScan QR done";

function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("checkMail").timeBased().everyHours(1).create();   // a safety net: the app also asks it to check when it opens
  checkMail();
}

function pick(re, text) { var m = re.exec(text); return m ? m[1].trim() : ""; }

// One email can hold several orders, each with its own number and QR code
function parseOrders(html) {
  return html.split(/Order number\s*/i).slice(1).map(function (block) {
    return {
      cd: pick(/^(\d+)/, block),
      qr: pick(/(https:\/\/business\.parcel\.royalmail\.com\/docs\/olp\/qr\/[0-9a-f-]+\/[0-9a-f-]+\/?)/i, block),
      recipient: pick(/Recipient:<\/strong>\s*([^<]+)/i, block),
      service: pick(/Postage service:<\/strong>\s*([^<]+)/i, block),
      cost: pick(/Total Postage cost:<\/strong>\s*(?:&#xA3;|&pound;|£)\s*([\d.]+)/i, block),
      postBy: pick(/Item must be posted by:<\/strong>\s*([\d\/]+)/i, block)
    };
  }).filter(function (o) { return o.cd && o.qr; });
}

// RecordScan opens this address with your key to ask for a check right now
function doGet(e) {
  var ok = e && e.parameter && e.parameter.key === KEY;
  var p = (e && e.parameter) || {};
  // cd=1007 (or all=1) means "look again, even at emails already done" - used by Reload from email
  if (ok && p.ping) return ContentService.createTextOutput(JSON.stringify({ ok: true, ping: true })).setMimeType(ContentService.MimeType.JSON);   // Check my setup: answer without reading any mail
  var added = ok ? checkMail(p.cd ? { cd: String(p.cd) } : p.all ? { all: true } : null) : -1;
  return ContentService.createTextOutput(JSON.stringify(ok ? { ok: true, added: added } : { ok: false })).setMimeType(ContentService.MimeType.JSON);
}

function checkMail(opts) {
  opts = opts || {};
  var again = !!(opts.cd || opts.all), added = 0;
  var label = GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
  var threads = GmailApp.search('from:no-reply@royalmail.com subject:"Payment confirmation" ' + (again ? "" : '-label:"' + LABEL + '" ') + 'newer_than:7d');
  Logger.log("Emails to look at: " + threads.length + " (site " + SITE + ")");
  threads.forEach(function (th) {
    var ok = true;
    th.getMessages().forEach(function (msg) {
      var found = parseOrders(msg.getBody()).filter(function (o) { return !opts.cd || o.cd === opts.cd; });
      Logger.log("Email " + msg.getDate() + ": " + found.length + " order(s) with a QR code");
      found.forEach(function (o) {
        try {
          var img = UrlFetchApp.fetch(o.qr, { muteHttpExceptions: true });
          Logger.log("Order " + o.cd + ": QR image answered " + img.getResponseCode());
          if (img.getResponseCode() !== 200) { ok = false; return; }
          o.image = Utilities.base64Encode(img.getContent());
          var res = UrlFetchApp.fetch(SITE + "/api/inbound/qr", {
            method: "post", contentType: "application/json", headers: { "x-cron-key": KEY },
            payload: JSON.stringify(o), muteHttpExceptions: true
          });
          Logger.log("Order " + o.cd + ": RecordScan answered " + res.getResponseCode() + " " + res.getContentText().slice(0, 150));
          if (res.getResponseCode() !== 200) ok = false; else added++;
        } catch (e) { ok = false; Logger.log("Order " + o.cd + ": error " + e); }
      });
    });
    if (ok) th.addLabel(label);   // anything that failed is tried again on the next run
  });
  return added;
}
