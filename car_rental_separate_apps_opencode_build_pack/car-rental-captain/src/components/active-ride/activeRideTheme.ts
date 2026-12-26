import type { MapStyleElement } from 'react-native-maps';

export const CALM_EMERALD_MAP_STYLE: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#EEF4F0' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#5F6F66' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#F6FBF5' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#D7EBDF' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#E1EAE4' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#CFDAD3' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#CFE4DF' }] },
];
