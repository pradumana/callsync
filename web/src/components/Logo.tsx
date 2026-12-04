import React from 'react';
import logoImg from '../../public/favicon.png';

interface LogoProps {
  size?: number;
  showText?: boolean;
}

export default function Logo({ size = 32, showText = true }: LogoProps) {
  return (
    <div className="flex items-center gap-2">
      <img
        src={logoImg}
        alt="CallSync logo"
        width={size}
        height={size}
        style={{ objectFit: 'contain' }}
      />
      {showText && (
        <span className="font-semibold text-gray-900 text-lg">CallSync</span>
      )}
    </div>
  );
}
