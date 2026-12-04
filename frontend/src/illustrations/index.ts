import type { ComponentType } from 'react';
import type { ArtProps } from './Art';
import DollFigure from './DollFigure';
import ForestScene from './ForestScene';
import HallwayScene from './HallwayScene';
import HouseDoor from './HouseDoor';
import RoomScene from './RoomScene';
import SilhouetteFigure from './SilhouetteFigure';

export type { ArtProps } from './Art';
export { default as EmblemMark, EMBLEM_GEOMETRY } from './EmblemMark';
export { default as Wordmark } from './Wordmark';
export { DollFigure, ForestScene, HallwayScene, HouseDoor, RoomScene, SilhouetteFigure };

/** Names accepted by IllustrationCard and CinematicHero. */
export type IllustrationName = 'door' | 'hallway' | 'forest' | 'room' | 'silhouette' | 'doll';

export const ILLUSTRATIONS: Record<IllustrationName, ComponentType<ArtProps>> = {
  door: HouseDoor,
  hallway: HallwayScene,
  forest: ForestScene,
  room: RoomScene,
  silhouette: SilhouetteFigure,
  doll: DollFigure,
};
