import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type {
  RecipeSettingsScreen,
  RecipeSettingsView
} from '@/server/automations/recipe-settings-screen';
import { saveRecipeSettings } from './actions';

// T4-A2 (SPEC-4-S1-03 section 10). One card per recipe, its form built from the registry schema.
// States: never configured (defaults shown), invalid stored settings (banner), module off (link to
// modules), counsel review pending, no permission (read only), and saved, conflict or invalid input.

const RESULT_TEXT: Record<string, { role: 'status' | 'alert'; text: string }> = {
  saved: { role: 'status', text: 'Settings saved.' },
  conflict: {
    role: 'alert',
    text: 'Someone changed these settings while you were editing. Nothing was saved. Check the current values and save again.'
  },
  invalid: {
    role: 'alert',
    text: 'Some values are not allowed. Numbers must be inside the shown range, and the message text cannot contain links or unknown merge fields.'
  },
  forbidden: { role: 'alert', text: 'Only the account owner can change these settings.' },
  failed: { role: 'alert', text: 'The settings could not be saved. Try again.' }
};

export function RecipeSettingsSection(props: {
  screen: RecipeSettingsScreen;
  savedKey?: string;
  result?: string;
}) {
  const { screen } = props;
  return (
    <section aria-labelledby='recipe-settings-title' className='mt-8 grid gap-4'>
      <div className='grid gap-1'>
        <h2 id='recipe-settings-title' className='text-lg font-medium'>
          Recipe settings
        </h2>
        <p className='text-muted-foreground text-sm'>
          The timing and wording each automation uses. Every message still goes through the same
          checks: consent, quiet hours, and the do-not-call list.
        </p>
        {screen.testSendBlockedReason && (
          <p className='text-muted-foreground text-sm' role='note'>
            {screen.testSendBlockedReason}
          </p>
        )}
      </div>
      <div className='grid gap-4 md:grid-cols-2'>
        {screen.recipes.map((recipe) => (
          <RecipeCard
            key={recipe.key}
            recipe={recipe}
            canEdit={screen.canEdit}
            testSendBlockedReason={screen.testSendBlockedReason}
            notice={
              props.savedKey === recipe.key && props.result ? RESULT_TEXT[props.result] : undefined
            }
          />
        ))}
      </div>
    </section>
  );
}

function RecipeCard(props: {
  recipe: RecipeSettingsView;
  canEdit: boolean;
  testSendBlockedReason: string | null;
  notice?: { role: 'status' | 'alert'; text: string };
}) {
  const { recipe, canEdit, notice } = props;
  const id = (name: string) => `recipe-${recipe.key}-${name}`;
  const disabled = !canEdit || recipe.moduleOff;
  return (
    <Card id={`recipe-${recipe.key}`}>
      <CardHeader>
        <CardTitle>{recipe.label}</CardTitle>
      </CardHeader>
      <CardContent className='grid gap-3 text-sm'>
        {notice && <p role={notice.role}>{notice.text}</p>}
        {recipe.invalidConfig && (
          <p role='alert' className='border-destructive rounded-md border p-3'>
            The saved settings for this recipe are no longer valid, so it is off. The form shows the
            defaults. Save to fix it.
          </p>
        )}
        {recipe.moduleOff && (
          <p role='status' className='rounded-md border p-3'>
            This recipe&apos;s module is off for your account.{' '}
            <Link className='underline' href='/dashboard/settings/systems'>
              See your systems
            </Link>
          </p>
        )}
        {recipe.needsCounsel && (
          <p role='status' className='rounded-md border p-3'>
            This recipe stays off until its wording has a legal review.
          </p>
        )}
        <p className='text-muted-foreground'>
          Version {recipe.settingsVersion}
          {recipe.lastChange
            ? ` · last changed ${recipe.lastChange.at} by ${recipe.lastChange.by}`
            : recipe.configured
              ? ''
              : ' · not set up yet, showing the defaults'}
        </p>
        {!canEdit && (
          <p className='text-muted-foreground'>Only the account owner can change these settings.</p>
        )}
        <form
          action={saveRecipeSettings.bind(null, recipe.key, recipe.settingsVersion)}
          className='grid gap-3'
        >
          <fieldset disabled={disabled} className='grid gap-3'>
            <legend className='sr-only'>{recipe.label} settings</legend>
            {recipe.fields.map((field) => {
              const value = recipe.invalidConfig
                ? field.defaultValue
                : (recipe.settings[field.name] ?? field.defaultValue);
              const hintId = field.hint ? id(`${field.name}-hint`) : undefined;
              return (
                <div key={field.name} className='grid gap-1'>
                  <label htmlFor={id(field.name)}>{field.label}</label>
                  {field.kind === 'number' ? (
                    <input
                      id={id(field.name)}
                      name={field.name}
                      type='number'
                      inputMode='numeric'
                      step={1}
                      min={field.min}
                      max={field.max}
                      required
                      defaultValue={Number(value)}
                      aria-describedby={hintId}
                      className='min-h-11 w-32 rounded-md border px-3'
                    />
                  ) : (
                    <textarea
                      id={id(field.name)}
                      name={field.name}
                      maxLength={field.maxLength}
                      rows={3}
                      defaultValue={String(value)}
                      aria-describedby={hintId}
                      className='rounded-md border p-2'
                    />
                  )}
                  {field.hint && (
                    <p id={hintId} className='text-muted-foreground text-xs'>
                      {field.hint}
                    </p>
                  )}
                </div>
              );
            })}
            {canEdit && (
              <div className='flex flex-wrap items-center gap-2'>
                <Button type='submit' className='min-h-11'>
                  Save settings
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-11'
                  disabled
                  aria-describedby={id('test-send-reason')}
                >
                  Send a test
                </Button>
                <span id={id('test-send-reason')} className='text-muted-foreground text-xs'>
                  {props.testSendBlockedReason ?? ''}
                </span>
              </div>
            )}
          </fieldset>
        </form>
      </CardContent>
    </Card>
  );
}
