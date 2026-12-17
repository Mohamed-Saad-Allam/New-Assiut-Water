import React from 'react';

export const MapViewportSkeleton: React.FC = () => (
  <div
    aria-label="جارٍ تحميل الخريطة ثلاثية الأبعاد"
    className="fixed inset-0 z-0 flex items-center justify-center bg-[#0B1120]"
  >
    <div
      className="pointer-events-none absolute inset-0 opacity-20"
      style={{
        backgroundImage:
          'linear-gradient(to right, #1e293b 1px, transparent 1px), linear-gradient(to bottom, #1e293b 1px, transparent 1px)',
        backgroundSize: '48px 48px',
      }}
    />
    <div className="studio-card relative flex items-center gap-2.5 rounded-lg px-4 py-2.5 text-xs font-medium text-[#7DD3FC]">
      <span className="h-2.5 w-2.5 animate-ping rounded-full bg-[#38BDF8]" />
      <span>جارٍ تهيئة المحرك ثلاثي الأبعاد والشبكة...</span>
    </div>
  </div>
);

export const OverlaySideSkeleton: React.FC = () => (
  <div className="pointer-events-none fixed inset-0 top-[3.25rem] z-20 flex justify-between p-3">
    <div className="studio-card h-44 w-[288px] animate-pulse rounded-md p-3 2xl:w-[336px]">
      <div className="mb-2 h-3 w-28 rounded bg-[#1E2532]" />
      <div className="mb-2 h-7 w-full rounded bg-[#151B26]" />
      <div className="h-20 w-full rounded bg-[#151B26]" />
    </div>
    <div className="studio-card h-36 w-[288px] animate-pulse rounded-md p-3 2xl:w-[336px]">
      <div className="mb-2 h-3 w-24 rounded bg-[#1E2532]" />
      <div className="h-20 w-full rounded bg-[#151B26]" />
    </div>
  </div>
);

export const DrawerSkeleton: React.FC<{ compact?: boolean }> = ({ compact }) => (
  <div className={`studio-card animate-pulse rounded-md p-3 ${compact ? 'w-[276px] 2xl:w-[320px]' : 'w-full'}`}>
    <div className="mb-2 h-3 w-36 rounded bg-[#1E2532]" />
    <div className="h-14 w-full rounded bg-[#151B26]" />
  </div>
);
