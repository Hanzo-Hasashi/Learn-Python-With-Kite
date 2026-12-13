BEGIN;

UPDATE public.lessons
SET content = replace(
  replace(
    replace(
      replace(content,
        $old_syntax$Syntax
async def fetch(): ...
result = await fetch()
asyncio.run(main())$old_syntax$,
        $new_syntax$Syntax
async def fetch(): ...
result = await fetch()
await main()  # In Kite's interactive runner
asyncio.run(main())  # In a standalone script$new_syntax$),
      $old_example$Worked example
import asyncio

async def label(value):
    await asyncio.sleep(0)
    return value.upper()

async def main():
    results = await asyncio.gather(label("users"), label("lessons"))
    print(", ".join(results))

asyncio.run(main())$old_example$,
      $new_example$Worked example
import asyncio

async def label(value):
    await asyncio.sleep(0)
    return value.upper()

async def main():
    results = await asyncio.gather(label("users"), label("lessons"))
    print(", ".join(results))

await main()$new_example$),
      $old_walkthrough$11. `asyncio.run(main())` — This statement uses the current values to perform the operation shown.$old_walkthrough$,
      $new_walkthrough$11. `await main()` — This runs the main coroutine inside Kite's active interactive event loop.$new_walkthrough$),
    $old_common$Calling a coroutine without awaiting or scheduling it does not run its body.$old_common$,
    $new_common$Calling a coroutine without awaiting or scheduling it does not run its body. Kite's interactive runner already has an active event loop, so use `await main()` there; use `asyncio.run(main())` in a standalone script.$new_common$)
WHERE id = 'python-advanced-asyncio';

COMMIT;
