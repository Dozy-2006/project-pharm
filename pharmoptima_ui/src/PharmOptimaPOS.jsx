import React, { useState, useEffect } from 'react';
import { ShoppingCart, LogIn } from 'lucide-react';
import PharmOptimaSale from './PharmOptimaSale';
import PharmOptimaPurchase from './PharmOptimaPurchase';

export default function PharmOptimaPOS() {
    const [activeView, setActiveView] = useState('sale');

    // Bind Global Alt+S and Alt+P logic
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.altKey && e.key.toLowerCase() === 's') {
                e.preventDefault();
                setActiveView('sale');
            } else if (e.altKey && e.key.toLowerCase() === 'p') {
                e.preventDefault();
                setActiveView('purchase');
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    return (
        <div className="flex flex-col flex-1 w-full min-h-0 bg-[#f4f6f9] border border-gray-300 shadow-2xl rounded">

            {/* Native Modules Switcher Header */}
            <div className="bg-[#2c3e50] p-2 flex gap-4 items-center justify-center border-b-4 border-[#1a252f]">
                <button
                    onClick={() => setActiveView('sale')}
                    className={`flex items-center gap-2 px-6 py-1.5 font-bold rounded-sm border transition-all ${activeView === 'sale' ? 'bg-[#1b4f3b] text-white border-green-400 shadow-[inset_0_2px_4px_rgba(0,0,0,0.6)]' : 'bg-[#ecf0f1] text-[#2c3e50] border-gray-400 hover:bg-[#bdc3c7]'}`}
                >
                    <ShoppingCart className="w-4 h-4" />
                    Sale Entry (Alt+S)
                </button>
                <button
                    onClick={() => setActiveView('purchase')}
                    className={`flex items-center gap-2 px-6 py-1.5 font-bold rounded-sm border transition-all ${activeView === 'purchase' ? 'bg-[#1b4f3b] text-white border-green-400 shadow-[inset_0_2px_4px_rgba(0,0,0,0.6)]' : 'bg-[#ecf0f1] text-[#2c3e50] border-gray-400 hover:bg-[#bdc3c7]'}`}
                >
                    <LogIn className="w-4 h-4" />
                    Purchase Entry (Alt+P)
                </button>
            </div>

            {/* Render Both Native Interfaces but toggle visibility to cache states */}
            <div className="flex-1 overflow-hidden p-1 flex flex-col min-h-0">
                <div className={`flex-1 min-h-0 w-full flex-col ${activeView === 'sale' ? 'flex' : 'hidden'}`}>
                    <PharmOptimaSale isActiveTab={activeView === 'sale'} />
                </div>
                <div className={`flex-1 min-h-0 w-full flex-col ${activeView === 'purchase' ? 'flex' : 'hidden'}`}>
                    <PharmOptimaPurchase isActiveTab={activeView === 'purchase'} />
                </div>
            </div>

        </div>
    );
}
