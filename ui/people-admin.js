// Teams and people across every tournament.

import { plainHead, scopeBar } from './ui-kit.js';
import { mountSheet } from './sheet.js';
import { TEAM_COLUMNS, teamRows, saveTeams, playerColumns, playerRows, savePlayers } from './site-admin.js';
import {
  REGISTRY_COLUMNS, registryRows, registryRowRule, saveRegistry, REGISTRY_EMPTY,
  assignmentColumns, assignmentRows, assignmentRowRule, saveAssignments,
} from './creators-admin.js';

const TABS = [['teams', 'TEAMS'], ['players', 'PLAYERS'], ['creators', 'CREATORS'], ['assignments', 'ASSIGNMENTS']];
const NOTES = {
  teams: 'Every team on the site. Drag an image onto the logo cell to give a team a logo, which the audience sees on the Teams page and on every tournament the team plays; the leader photo beside it is the captain\'s photo, changed on the Players tab. Renaming a team updates champion records and standings. Type into an empty row to add a team with its name, captain, founding date, region, and the team\'s Twitch, Instagram and X links.',
  players: 'Every player on the site. Drag an image onto the photo cell to give a player a face, or click the cell to choose a file. Renaming a player updates solo matches and champion records. Type into an empty row to add a player with their in-game name, team (or solo competitor) and jersey; a player\'s rank, quote and short description fill out the player card someone opens from their team, and their Twitch, Instagram and X links show on their profile and on every tournament they play.',
  creators: 'One creator per row. Paste rows straight from your Google Sheet to add many at once; a header row is matched by name.',
  assignments: 'Every creator booking across every event. Type a creator or event name and pick it from the suggestions.',
};

export function renderPeople(container, tab) {
  tab = TABS.some(([key]) => key === tab) ? tab : 'teams';
  container.innerHTML = plainHead('Teams & People', 'TEAMS, PLAYERS AND CREATORS ACROSS EVERY EVENT', 'ADMIN &middot; MTB EVENTS')
    + scopeBar({ kind: 'global', badge: 'SITE WIDE', title: 'Every tournament shares this page', note: 'A change here shows up in every tournament, past and future. To change one tournament only, open it in Tournament Management.' })
    + `<div class="sheet-tabs global" data-people-tabs>${TABS.map(([key, label]) => `<a class="sheet-tab${tab === key ? ' active' : ''}" href="#/admin/people/${key}">${label}</a>`).join('')}</div>`
    + `<p class="sheet-note" data-people-note>${NOTES[tab]}</p>`
    + '<div data-people-panel></div>';
  const panel = container.querySelector('[data-people-panel]');
  if (tab === 'teams') mountSheet(panel, { columns: TEAM_COLUMNS, rows: teamRows(), keyField: 'id', allowAdd: true, newRow: () => ({ isNew: true }), storageKey: 'people-teams', exportName: 'teams', frozenColumns: 3, onSave: saveTeams });
  else if (tab === 'players') mountSheet(panel, { columns: playerColumns(), rows: playerRows(), keyField: 'id', allowAdd: true, newRow: () => ({ isNew: true, teamId: null, jersey: null }), storageKey: 'people-players', exportName: 'players', frozenColumns: 2, onSave: savePlayers });
  else if (tab === 'creators') mountSheet(panel, {
    columns: REGISTRY_COLUMNS, rows: registryRows(), keyField: 'id', allowAdd: true, allowDelete: true,
    storageKey: 'people-creators', exportName: 'creators',
    emptyText: REGISTRY_EMPTY, validateRow: registryRowRule, onSave: saveRegistry,
  });
  else mountSheet(panel, {
    columns: assignmentColumns(), rows: assignmentRows(), keyField: 'id', allowAdd: true, allowDelete: true,
    storageKey: 'people-assignments', exportName: 'creator-assignments', newRow: () => ({ status: 'Active' }),
    emptyText: 'No assignments yet. Type into an empty row to book a creator.', validateRow: assignmentRowRule, onSave: saveAssignments,
  });
}
