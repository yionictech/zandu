import { create } from 'qrcode/lib/core/qrcode';
import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

/**
 * QR code dessiné en SVG (modules noirs sur fond blanc, marge de 2 modules) : lisible par
 * n'importe quel lecteur, même écran au minimum de luminosité.
 */
export function QrCode({
  value,
  size = 220,
  testID,
}: {
  value: string;
  size?: number;
  testID?: string;
}) {
  const { path, count } = useMemo(() => {
    const { modules } = create(value, { errorCorrectionLevel: 'M' });
    let d = '';
    for (let y = 0; y < modules.size; y++)
      for (let x = 0; x < modules.size; x++)
        if (modules.data[y * modules.size + x]) d += `M${x + 2} ${y + 2}h1v1h-1z`;
    return { path: d, count: modules.size + 4 };
  }, [value]);
  return (
    <View
      testID={testID}
      accessibilityLabel={value}
      style={{ width: size, height: size, alignSelf: 'center' }}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${count} ${count}`}>
        <Rect x={0} y={0} width={count} height={count} fill="#ffffff" />
        <Path d={path} fill="#000000" />
      </Svg>
    </View>
  );
}
