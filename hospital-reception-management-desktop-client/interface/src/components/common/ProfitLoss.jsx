import React from "react";
import { Card } from "primereact/card";
import { Button } from "primereact/button";

function ProfitLoss() {
    return (
        <Card className="flex items-center p-4 shadow-2 border-round" style={{ width: '300px' }}>
            {/* Left Section */}
            <div >
                <h6 className="m-0 text-900">Orders</h6>
                <h2 className="text-3xl text-primary font-bold m-0">152</h2>
                <p className="text-green-500 m-0 text-sm">
                    24 new <span className="text-500">since last visit</span>
                </p>
            </div>

            {/* Right Section - Icon */}
            <div className="flex align-items-center justify-content-center bg-blue-100 border-circle p-3">
                <Button
                    icon="pi pi-shopping-cart"
                    className="p-button-rounded p-button-text p-button-primary"
                    style={{ fontSize: "24px" }}
                />
            </div>
        </Card>
    );
}

export default ProfitLoss;
