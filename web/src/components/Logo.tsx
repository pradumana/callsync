import React from 'react';

interface LogoProps {
  size?: number;
  showText?: boolean;
}

export default function Logo({ size = 32, showText = true }: LogoProps) {
  const scaleFactor = size / 64;

  return (
    <div className="flex items-center gap-2">
      <svg 
        width={size} 
        height={size} 
        viewBox="0 0 64 64" 
        fill="none" 
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Gradient definitions */}
        <defs>
          <linearGradient id="logoGradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" style={{ stopColor: '#4F46E5', stopOpacity: 1 }} />
            <stop offset="100%" style={{ stopColor: '#7C3AED', stopOpacity: 1 }} />
          </linearGradient>
        </defs>
        
        {/* Background circle */}
        <circle cx="32" cy="32" r="32" fill="url(#logoGradient)"/>
        
        {/* Phone handset shape integrated with sync arrows */}
        <path 
          d="M 20 18 C 20 16.9 20.9 16 22 16 L 28 16 C 29.1 16 30 16.9 30 18 L 30 24 L 20 24 Z" 
          fill="white" 
          opacity="0.9"
        />
        
        <path 
          d="M 34 40 L 34 46 C 34 47.1 34.9 48 36 48 L 42 48 C 43.1 48 44 47.1 44 46 L 44 40 Z" 
          fill="white" 
          opacity="0.9"
        />
        
        {/* Curved connection line */}
        <path 
          d="M 25 24 Q 32 32 39 40" 
          stroke="white" 
          strokeWidth="2.5" 
          strokeLinecap="round"
          fill="none"
          opacity="0.95"
        />
        
        {/* Circular sync arrows */}
        <g opacity="0.95">
          {/* Top right arrow (clockwise) */}
          <path 
            d="M 42 22 A 6 6 0 0 1 38 28" 
            stroke="white" 
            strokeWidth="2.2" 
            strokeLinecap="round"
            fill="none"
          />
          <path d="M 42 22 L 42 26 L 38 24 Z" fill="white"/>
          
          {/* Bottom left arrow (counter-clockwise) */}
          <path 
            d="M 22 42 A 6 6 0 0 1 26 36" 
            stroke="white" 
            strokeWidth="2.2" 
            strokeLinecap="round"
            fill="none"
          />
          <path d="M 22 42 L 22 38 L 26 40 Z" fill="white"/>
        </g>
      </svg>
      {showText && (
        <span className="font-semibold text-gray-900 text-lg">CallSync</span>
      )}
    </div>
  );
}
