"""Makes data/datasets/support-tickets.csv: a made-up help desk's ticket events. Nothing in it is real.

The same seed gives the same file.

Usage: python3 -I data/scripts/make_support_tickets.py
"""
import csv
import random
from datetime import datetime, timedelta
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "datasets" / "support-tickets.csv"
SEED = 72
TICKETS = 600


def main():
    rng = random.Random(SEED)
    rows = []
    for n in range(1, TICKETS + 1):
        priority = rng.choices(["Low", "Normal", "High"], [3, 5, 2])[0]
        channel = rng.choices(["Email", "Web form", "Chat", "Phone"], [4, 3, 2, 1])[0]
        # High priority is answered sooner.
        pace = {"Low": 2.0, "Normal": 1.0, "High": 0.35}[priority]
        at = datetime(2025, 1, 1) + timedelta(minutes=rng.randrange(180 * 24 * 60))

        def add(event, hours):
            nonlocal at
            at += timedelta(minutes=max(1, round(hours * 60 * rng.lognormvariate(0, 0.6))))
            rows.append([f"T-{n:04d}", event, at.strftime("%Y-%m-%d %H:%M"), priority, channel])

        add("Opened", 0)
        if rng.random() < 0.05:
            add("Closed unanswered", 120)
            continue
        add("Assigned", (0.2 if channel == "Chat" else 3) * pace)
        if rng.random() < (0.3 if priority == "High" else 0.08):
            add("Escalated", 2 * pace)
        add("Agent replied", 5 * pace)
        while rng.random() < 0.34:
            add("Customer replied", 20)
            if rng.random() < 0.12:
                add("Escalated", 4 * pace)
            add("Agent replied", 7 * pace)
        if rng.random() < 0.9:
            add("Solved", 26 * pace)
            if rng.random() < 0.08:
                add("Reopened", 50)
                add("Agent replied", 6 * pace)
                add("Solved", 20 * pace)

    with open(OUT, "w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(["Ticket ID", "Event", "Time", "Priority", "Channel"])
        writer.writerows(rows)
    print(f"{len(rows)} rows, {TICKETS} tickets")


if __name__ == "__main__":
    main()
