# Layoff Workday Payslip Downloader

Automatically downloads all your payslips from Workday as PDFs. Built for terminated employees who want to save their pay history before losing access.

## Prerequisites

- **Node.js** v18 or later ([nodejs.org](https://nodejs.org))
- **One-time password setup completed** — log into Workday manually in your browser at least once and complete the one-time password setup before running this script

## Setup

1. **Clone or copy this folder**, then run setup:

   ```bash
   cd workday-payslips
   npm run setup
   ```

   This installs dependencies and downloads the Chromium browser used for automation.

2. That's it. Configuration is handled on first run (see below).

## Usage

```bash
node index.js
```

On first run the script will prompt you for your Workday domain, username, and password, then save them to a local `.env` file so you don't have to enter them again:

```
Missing configuration. Please provide the following:

Workday company name: yourcompany
Username: you@example.com
Password: ••••••••

Configuration saved to /path/to/workday-payslips/.env
```

To change your configuration later, edit or delete the `.env` file and re-run.

## What it does

1. Opens a visible Chrome window and logs into Workday
2. Dismisses the "Trust this device?" prompt (if shown)
3. Clicks the **My Payslips** button on the home page
4. Scrolls the payslip table to load all rows (Workday lazy-loads them)
5. For each payslip row, right-clicks **View** and selects **View Printable Version** to download the PDF
6. Saves each PDF to the `payslips/` folder, named by payment date (e.g. `payslip_05-15-2026.pdf`)

## Output

All PDFs are saved to:

```
workday-payslips/
  payslips/
    payslip_05-15-2026.pdf
    payslip_05-01-2026.pdf
    ...
```

## Notes

- The browser runs in **headed mode** (visible window) so you can watch the progress and troubleshoot if needed.
- The `.env` file containing your credentials is git-ignored and never committed.
- If Workday's UI changes and a selector breaks, the script will throw a timeout error indicating which step failed.
