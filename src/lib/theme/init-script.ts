/**
 * Builds the inline <head> script that applies the persisted theme before
 * first paint (prevents flash / FOUC on reload).
 *
 * The script only depends on the localStorage format of `theme-store.ts`
 * (zustand persist envelope: {"state":{...},"version":N}).
 */

import { FONT_FAMILY_STACKS } from './types';

export function buildThemeInitScript(storageKey: string): string {
  // Written as a compact IIFE; keep it dependency-free and ES5-ish so it
  // runs before any framework code.
  return `(function(){try{
var KEY=${JSON.stringify(storageKey)};
var FONTS=${JSON.stringify(FONT_FAMILY_STACKS)};
var raw=window.localStorage.getItem(KEY);
var themeId='light';
var customs=[];
if(raw){var p=JSON.parse(raw);if(p&&p.state){themeId=p.state.themeId||'light';customs=p.state.customThemes||[];}}
if(themeId==='scheduled')themeId='light';
var resolved=themeId;
if(themeId==='system'){resolved=(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light';}
var root=document.documentElement;
root.setAttribute('data-theme',resolved);
// f6-2: 自定义主题按 base 判定 dark——内置主题 id 与 base 恰好一致
// （themes.ts），行为不变；base:'light' 的自定义主题首帧不再渲染成暗色。
var theme=null;
for(var i=0;i<customs.length;i++){if(customs[i].id===themeId){theme=customs[i];break;}}
var isDark=theme?(theme.base==='dark'):(resolved==='dark'||resolved==='high-contrast');
root.classList.toggle('dark',isDark);
root.classList.toggle('high-contrast',resolved==='high-contrast');
root.classList.toggle('warm',resolved==='warm');
root.style.colorScheme=isDark?'dark':'light';
if(theme){
var vars=theme.variables||{};
for(var k in vars){if(k.indexOf('--')===0)root.style.setProperty(k,vars[k]);}
if(typeof theme.radius==='number')root.style.setProperty('--radius',theme.radius+'rem');
if(typeof theme.fontSize==='number')root.style.fontSize=theme.fontSize+'px';
if(typeof theme.spacing==='number')root.style.setProperty('--spacing',theme.spacing+'rem');
if(theme.fontFamily&&Object.prototype.hasOwnProperty.call(FONTS,theme.fontFamily))root.style.setProperty('font-family',FONTS[theme.fontFamily]);
}
}catch(e){}})();`;
}
