# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: portfolio-charts.e2e.ts >> portfolio-vectors API >> a range ending in the future does not invent data after today
- Location: e2e/portfolio-charts.e2e.ts:700:3

# Error details

```
Error: expect(received).toBe(expected) // Object.is equality

Expected: "2026-11-29"
Received: "2026-12-04"
```

# Test source

```ts
  616 |     );
  617 |     expect((assets.AAPL ?? [])[0]).toBeCloseTo(5 * stubPrice('AAPL', shiftDay(start, -1)) * 4, 6);
  618 |   });
  619 | 
  620 |   test('a range starting before the first operation is flat zero until it', async ({ api }) => {
  621 |     const scenario = await createScenario(api, mainLegs());
  622 |     const start = shiftDay(scenario.start, -30);
  623 |     const body = await fetchVectors(api, scenario, start, scenario.end);
  624 |     const dates = datesOf(body);
  625 |     expect(dates).toHaveLength(91);
  626 |     const model = buildModel(mainLegs(), 'PLN', start, scenario.end);
  627 |     for (const [key, expected] of [
  628 |       ['portfolio_value_vector', model.portfolioValue],
  629 |       ['net_deposits_vector', model.netDeposits],
  630 |     ] as const) {
  631 |       expectSeries(seriesOf(body, key), expected, model.dates, key);
  632 |     }
  633 |     expect(
  634 |       seriesOf(body, 'portfolio_value_vector')
  635 |         .slice(0, 30)
  636 |         .every((v) => v === 0)
  637 |     ).toBe(true);
  638 |     expect(
  639 |       seriesOf(body, 'twr_index_vector')
  640 |         .slice(0, 31)
  641 |         .every((v) => v === 1)
  642 |     ).toBe(true);
  643 |   });
  644 | 
  645 |   test('a range ending on a past weekday values that day at its own close, not at the current price', async ({
  646 |     api,
  647 |   }) => {
  648 |     const scenario = await createScenario(api, mainLegs());
  649 |     const end = dayAgo(weekdayAgo(8));
  650 |     const body = await fetchVectors(api, scenario, scenario.start, end);
  651 |     const model = buildModel(mainLegs(), 'PLN', scenario.start, end);
  652 |     const assets = namedSeriesOf(body, 'assets');
  653 |     for (const [ticker, expected] of Object.entries(model.assets)) {
  654 |       expectSeries(assets[ticker] ?? [], expected, model.dates, `value of ${ticker}`);
  655 |     }
  656 |     expectSeries(
  657 |       seriesOf(body, 'portfolio_value_vector'),
  658 |       model.portfolioValue,
  659 |       model.dates,
  660 |       'value'
  661 |     );
  662 |   });
  663 | 
  664 |   test('a single-day range on a weekend carries the last close', async ({ api }) => {
  665 |     const scenario = await createScenario(api, mainLegs());
  666 |     let saturdayAgo = 20;
  667 |     while (new Date(Date.parse(dayAgo(saturdayAgo))).getUTCDay() !== 6) saturdayAgo += 1;
  668 |     const day = dayAgo(saturdayAgo);
  669 |     const response = await rawVectors(api, {
  670 |       portfolioName: scenario.name,
  671 |       startDate: day,
  672 |       endDate: day,
  673 |       interval: '1d',
  674 |       vectors: '["portfolio_value_vector"]',
  675 |     });
  676 |     expect(response.status, JSON.stringify(response.body)).toBe(200);
  677 |     const model = buildModel(mainLegs(), 'PLN', day, day);
  678 |     expectSeries(
  679 |       seriesOf(response.body, 'portfolio_value_vector'),
  680 |       model.portfolioValue,
  681 |       model.dates,
  682 |       'value'
  683 |     );
  684 |   });
  685 | 
  686 |   test('a single-day range returns one point', async ({ api }) => {
  687 |     const scenario = await createScenario(api, mainLegs());
  688 |     const day = dayAgo(weekdayAgo(12));
  689 |     const body = await fetchVectors(api, scenario, day, day, ['portfolio_value_vector', 'assets']);
  690 |     expect(datesOf(body)).toEqual([day]);
  691 |     const model = buildModel(mainLegs(), 'PLN', day, day);
  692 |     expectSeries(
  693 |       seriesOf(body, 'portfolio_value_vector'),
  694 |       model.portfolioValue,
  695 |       model.dates,
  696 |       'value'
  697 |     );
  698 |   });
  699 | 
  700 |   test('a range ending in the future does not invent data after today', async ({ api }) => {
  701 |     test.fail(
  702 |       true,
  703 |       'Open (B): a future endDate is accepted and flat-carried from today; clamp it or reject it with a code.'
  704 |     );
  705 |     const scenario = await createScenario(api, mainLegs());
  706 |     const future = shiftDay(todayUtc(), 5);
  707 |     const response = await rawVectors(api, {
  708 |       portfolioName: scenario.name,
  709 |       startDate: scenario.start,
  710 |       endDate: future,
  711 |       interval: '1d',
  712 |       vectors: '["portfolio_value_vector"]',
  713 |     });
  714 |     // either rejected with a code or cut off at today; never five flat made-up days
  715 |     if (response.status === 200) {
> 716 |       expect(datesOf(response.body).at(-1)).toBe(todayUtc());
      |                                             ^ Error: expect(received).toBe(expected) // Object.is equality
  717 |     } else {
  718 |       expect(response.status).toBe(400);
  719 |       expect(response.body.code).toBeTruthy();
  720 |     }
  721 |   });
  722 | 
  723 |   test('rejects intervals other than daily with UNSUPPORTED_INTERVAL', async ({ api }) => {
  724 |     const scenario = await createScenario(api, mainLegs());
  725 |     for (const interval of ['1w', '1wk', '1mo', '1m', '1h', 'weekly', 'monthly']) {
  726 |       const response = await rawVectors(api, {
  727 |         portfolioName: scenario.name,
  728 |         startDate: scenario.start,
  729 |         endDate: scenario.end,
  730 |         interval,
  731 |       });
  732 |       expect(response.status, interval).toBe(400);
  733 |       expect(response.body.code, interval).toBe('UNSUPPORTED_INTERVAL');
  734 |     }
  735 |   });
  736 | 
  737 |   test('rejects startDate after endDate with INVALID_DATE_RANGE', async ({ api }) => {
  738 |     const scenario = await createScenario(api, mainLegs());
  739 |     const response = await rawVectors(api, {
  740 |       portfolioName: scenario.name,
  741 |       startDate: scenario.end,
  742 |       endDate: scenario.start,
  743 |       interval: '1d',
  744 |     });
  745 |     expect(response.status).toBe(400);
  746 |     expect(response.body.code).toBe('INVALID_DATE_RANGE');
  747 |   });
  748 | 
  749 |   test('rejects a range longer than ten years with INVALID_DATE_RANGE', async ({ api }) => {
  750 |     const scenario = await createScenario(api, mainLegs());
  751 |     const response = await rawVectors(api, {
  752 |       portfolioName: scenario.name,
  753 |       startDate: '2010-01-01',
  754 |       endDate: scenario.end,
  755 |       interval: '1d',
  756 |     });
  757 |     expect(response.status).toBe(400);
  758 |     expect(response.body.code).toBe('INVALID_DATE_RANGE');
  759 |   });
  760 | 
  761 |   test('rejects malformed or missing dates with INVALID_DATE', async ({ api }) => {
  762 |     const scenario = await createScenario(api, mainLegs());
  763 |     const cases: Record<string, string>[] = [
  764 |       { startDate: '31-10-2026', endDate: scenario.end },
  765 |       { startDate: scenario.start, endDate: 'tomorrow' },
  766 |       { startDate: '2026-02-30', endDate: scenario.end },
  767 |       { endDate: scenario.end },
  768 |       { startDate: scenario.start },
  769 |     ];
  770 |     for (const dates of cases) {
  771 |       const response = await rawVectors(api, {
  772 |         portfolioName: scenario.name,
  773 |         interval: '1d',
  774 |         ...dates,
  775 |       });
  776 |       expect(response.status, JSON.stringify(dates)).toBe(400);
  777 |       expect(response.body.code, JSON.stringify(dates)).toBe('INVALID_DATE');
  778 |     }
  779 |   });
  780 | 
  781 |   test('rejects a vectors parameter that is not a JSON list with INVALID_VECTORS', async ({
  782 |     api,
  783 |   }) => {
  784 |     const scenario = await createScenario(api, mainLegs());
  785 |     for (const vectors of ['profit_vector', '{"a":1}', '"profit_vector"']) {
  786 |       const response = await rawVectors(api, {
  787 |         portfolioName: scenario.name,
  788 |         startDate: scenario.start,
  789 |         endDate: scenario.end,
  790 |         interval: '1d',
  791 |         vectors,
  792 |       });
  793 |       expect(response.status, vectors).toBe(400);
  794 |       expect(response.body.code, vectors).toBe('INVALID_VECTORS');
  795 |     }
  796 |   });
  797 | 
  798 |   test('rejects an unknown vector name with a code instead of silently dropping it', async ({
  799 |     api,
  800 |   }) => {
  801 |     test.fail(
  802 |       true,
  803 |       'Open (B): MetricsService skips an unknown vector name silently; INVALID_VECTORS would be clearer.'
  804 |     );
  805 |     const scenario = await createScenario(api, mainLegs());
  806 |     const response = await rawVectors(api, {
  807 |       portfolioName: scenario.name,
  808 |       startDate: scenario.start,
  809 |       endDate: scenario.end,
  810 |       interval: '1d',
  811 |       vectors: '["profit_vector","no_such_vector"]',
  812 |     });
  813 |     expect(response.status).toBe(400);
  814 |     expect(response.body.code).toBe('INVALID_VECTORS');
  815 |   });
  816 | 
```